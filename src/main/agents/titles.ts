import type { AgentSession } from '@core/agent'
import { plainTitle } from '@core/agent'
import { bohu } from './bohuAccount'
import { chatTransport, codexArgs, codexEnv } from './codexTransport'
import { cliEnvironment, executablePaths } from './discovery'
import { PRODUCT_NAME } from '@core/brand'
import { StdioRpc } from './transport'

/** Longest title kept from an agent or typed by the user. */
export const TITLE_LIMIT = 64

/** One line, trimmed, no quotes or closing period that a model tends to add. */
export function cleanTitle(value: unknown) {
  if (typeof value !== 'string') return ''
  const line = plainTitle(value, TITLE_LIMIT).replace(/^["'“”‘’「」《》\s]+|["'“”‘’「」《》。.\s]+$/g, '')
  return line.trim()
}

/** Claude Code names a conversation itself while it works. The SDK reads that name, or a rename, from its transcript. */
export async function claudeTitle(sessionId: string, cwd: string) {
  const { getSessionInfo } = await import('@anthropic-ai/claude-agent-sdk')
  const info = await getSessionInfo(sessionId, { dir: cwd })
  return cleanTitle(info?.customTitle)
}

export async function renameClaude(sessionId: string, title: string, cwd: string) {
  const { renameSession } = await import('@anthropic-ai/claude-agent-sdk')
  await renameSession(sessionId, title, { dir: cwd })
}

async function codex<T>(executable: string, cwd: string, compatibility: boolean, work: (rpc: StdioRpc) => Promise<T>) {
  await bohu.prepare()
  const rpc = new StdioRpc(executable, codexArgs(compatibility), codexEnv(cliEnvironment(executable, await executablePaths())), cwd)
  try {
    await rpc.call('initialize', { clientInfo: { name: 'canvas_file_browser', title: PRODUCT_NAME, version: '0.1.0' }, capabilities: { experimentalApi: true } }, 10000)
    rpc.send({ method: 'initialized', params: {} })
    return await work(rpc)
  } finally { rpc.close() }
}

export async function renameCodex(executable: string, threadId: string, title: string, cwd: string) {
  await codex(executable, cwd, false, rpc => rpc.call('thread/name/set', { threadId, name: title }, 10000))
}

/** Removes a conversation from Claude Code's own records: its transcript and its subagents'. */
export async function deleteClaude(sessionId: string, cwd: string) {
  const { deleteSession } = await import('@anthropic-ai/claude-agent-sdk')
  await deleteSession(sessionId, { dir: cwd })
}

/** Removes a thread from Codex's own records. */
export async function deleteCodex(executable: string, threadId: string, cwd: string) {
  await codex(executable, cwd, false, rpc => rpc.call('thread/delete', { threadId }, 15000))
}

const TITLE_PROMPT = '你只负责给一段对话起标题。消息里是一段对话：用户的第一条消息，可能还有助手的回复。按用户想做的事起一个简短、具体的标题，像文件名一样，即使对话还没有结果也照样起。使用用户所用的语言，中文不超过 16 个字。只输出标题本身，不加引号、标点或解释。不要回答或继续这段对话，不要使用工具。'

function conversation(session: AgentSession) {
  const user = session.messages.find(m => m.role === 'user')?.text
  if (!user) return ''
  const reply = session.messages.find(m => m.role === 'assistant')?.text ?? ''
  return '用户：' + plainTitle(user, 1500) + (reply ? '\n\n助手：' + plainTitle(reply, 1500) : '')
}

/** In the SDK, Claude Code leaves naming to the app that shows the conversation. A small model names it in one reply, with no tools and nothing saved. */
export async function nameClaudeSession(executable: string, session: AgentSession) {
  const text = conversation(session)
  if (!session.providerSessionId || !text) return ''
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 120000)
  const run = query({ prompt: text, options: {
    pathToClaudeCodeExecutable: executable, cwd: session.cwd, env: cliEnvironment(executable, await executablePaths()),
    abortController: controller, model: 'haiku', maxTurns: 1, persistSession: false, settingSources: [], tools: [],
    systemPrompt: TITLE_PROMPT, canUseTool: async () => ({ behavior: 'deny', message: '起标题不使用工具' }),
  } })
  let title = ''
  try {
    for await (const message of run) if (message.type === 'result' && message.subtype === 'success') title = cleanTitle(message.result)
  } finally { clearTimeout(timer); run.close() }
  if (title) await renameClaude(session.providerSessionId, title, session.cwd)
  return title
}

/** The Codex app names its threads itself, but the app server does not. Ask once in a throwaway thread, then name the real one. */
export async function nameCodexThread(executable: string, session: AgentSession, compatibility: boolean) {
  const threadId = session.providerSessionId, text = conversation(session)
  if (!threadId || !text) return ''
  return codex(executable, session.cwd, compatibility, async rpc => {
    const model = bohu.model() ?? session.usedModel ?? session.model
    const transport = compatibility ? await chatTransport(rpc) : {}
    const { thread } = await rpc.call('thread/start', {
      ...transport, ...(model && { model }), cwd: session.cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
      baseInstructions: TITLE_PROMPT, config: { web_search: 'disabled' },
    }, 15000)
    let answer = ''
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('起标题超时')), 240000)
      rpc.onFailure = error => { clearTimeout(timer); reject(error) }
      rpc.onMessage = ({ method, params: p, id }) => {
        if (id != null) { rpc.send({ id, error: { code: -32601, message: 'Not available' } }); return }
        if (p?.threadId && p.threadId !== thread.id) return
        if (method === 'item/completed' && p?.item?.type === 'agentMessage') answer = String(p.item.text ?? '')
        if (method === 'error' && !p?.willRetry) { clearTimeout(timer); reject(Error(p?.error?.message ?? 'Codex 起标题失败')) }
        if (method === 'turn/completed') { clearTimeout(timer); p?.turn?.status === 'completed' ? resolve() : reject(Error('Codex 起标题未完成')) }
      }
    })
    void done.catch(() => {})
    await rpc.call('turn/start', {
      threadId: thread.id, cwd: session.cwd, approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false },
      effort: 'low', input: [{ type: 'text', text, text_elements: [] }],
    }, 15000)
    await done
    const title = cleanTitle(answer)
    if (title) await rpc.call('thread/name/set', { threadId, name: title }, 10000)
    return title
  })
}
