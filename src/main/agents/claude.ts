import type { EffortLevel } from '@anthropic-ai/claude-agent-sdk'
import { browserPrompt, browserTools, type AgentBrowser } from './browserTools'
import { agentOption, type AgentQuestion, type AgentReference, type AgentSession, type AgentSink, type ToolStep } from '@core/agent'
import { claudeStep, stepActivity } from '@core/toolStep'
import { addTokens, noTokens, pictureSize, shareTokens, type ContextItem, type ContextLists, type ContextUse, type ModelTokens } from '@core/usage'
import { basename } from 'node:path'
import { folderOf } from './codexRecord'
import { cliEnvironment, executablePaths } from './discovery'
import { scopedPath } from './files'
import { WORKSPACE_INSTRUCTIONS } from './codex'
import { ClaudeInbox } from './claudeInbox'
import { randomUUID } from 'node:crypto'
import { ClaudeTextMessages } from './claudeText'
import { claudeApproval, claudeToolInput, claudeToolOutput, claudeToolTitle } from './claudeTools'
import { toolImages } from './toolImages'
import type { Shrink } from './imageInput'
import { claudeTitle } from './titles'
import { MEDIA_INSTRUCTIONS, schemas, descriptions, type MediaToolBridge } from '../media/contracts'

const count = (u: any) => ({ input: (Number(u?.input_tokens) || 0) + (Number(u?.cache_read_input_tokens) || 0) + (Number(u?.cache_creation_input_tokens) || 0), cached: Number(u?.cache_read_input_tokens) || 0, output: Number(u?.output_tokens) || 0 })

const PARTS: Record<string, keyof NonNullable<ContextUse['parts']>> = { system_prompt: 'prompt', system_tools: 'tools', mcp_tools: 'mcp', mcp_instructions: 'notes', custom_agents: 'agents', skills: 'skills', memory_files: 'memory', messages: 'talk' }
/** The CLI fetches the limit it works with after it started. Until then it tells the largest one the model has. */
const settling = 10_000
function claudeLists(u: any, cwd: string): ContextLists {
  const list = (items: any[] | undefined, name: (item: any) => ContextItem) => (items ?? []).filter(i => i?.tokens > 0).map(name).sort((a, b) => b.tokens - a.tokens).slice(0, 300)
  const tool = (t: any): ContextItem => ({ name: String(t.name).replace(/^mcp__(.+?)__/, ''), ...(t.serverName && { from: /^canvas_/.test(t.serverName) ? '唐伯虎' : String(t.serverName).replace(/^claude_ai_/, '').replaceAll('_', ' ') }), tokens: t.tokens })
  const lists: ContextLists = {
    mcp: list(u.mcpTools?.filter((t: any) => t.isLoaded !== false), tool),
    memory: list(u.memoryFiles, f => { const from = folderOf(String(f.path), cwd); return { name: basename(String(f.path)), ...(from && { from }), tokens: f.tokens } }),
    skills: list(u.skills?.skillFrontmatter, s => ({ name: String(s.name), ...(s.pluginName && { from: String(s.pluginName) }), tokens: s.tokens })),
    later: list(u.mcpTools?.filter((t: any) => t.isLoaded === false), tool),
  }
  return Object.fromEntries(Object.entries(lists).filter(([, items]) => items?.length))
}
/** The CLI's own account of its context. */
export function claudeContext(u: any, cwd = ''): ContextUse | undefined {
  if (!(u?.totalTokens > 0) || !(u.maxTokens > 0)) return
  const parts: NonNullable<ContextUse['parts']> = {}
  for (const row of u.categories ?? []) if (row.kind === 'used' && row.tokens > 0) { const part = PARTS[row.id] ?? 'system'; parts[part] = (parts[part] ?? 0) + row.tokens }
  const outside = (kind: string, id?: string) => (u.categories ?? []).reduce((n: number, row: any) => row.kind === kind && (!id || row.id === id) ? n + (row.tokens || 0) : n, 0) as number
  const buffer = outside('buffer'), later = { mcp: outside('deferred', 'mcp_tools_deferred'), system: outside('deferred', 'system_tools_deferred') }
  // The CLI counts a picture by its encoded text, so its results can come to many times the whole context.
  // What was said is text and right. Then the results are what that leaves.
  const m = u.messageBreakdown, all = parts.talk ?? 0, told = (m?.toolCallTokens ?? 0) + (m?.toolResultTokens ?? 0)
  const said = Math.min(all, (m?.assistantMessageTokens ?? 0) + (m?.userMessageTokens ?? 0) + (m?.attachmentTokens ?? 0) + (m?.redirectedContextTokens ?? 0))
  const results = Math.min(told, all - said)
  if (results) { parts.results = results; parts.talk = all - results }
  const tools = (m?.toolCallsByType ?? []).map((t: any) => ({ name: String(t.name).replace(/^mcp__(.+?)__/, ''), tokens: (t.callTokens ?? 0) + (t.resultTokens ?? 0) }))
    .filter((t: { tokens: number }) => t.tokens > 0).sort((a: { tokens: number }, b: { tokens: number }) => b.tokens - a.tokens).slice(0, 20)
  // The pictures are in the largest of them.
  let over = tools.reduce((n: number, t: { tokens: number }) => n + t.tokens, 0) - results
  for (const tool of tools) { if (over <= 0) break; const less = Math.min(over, tool.tokens); tool.tokens -= less; over -= less }
  tools.sort((a: { tokens: number }, b: { tokens: number }) => b.tokens - a.tokens)
  return { used: u.totalTokens, window: u.maxTokens, ...(typeof u.model === 'string' && u.model && { model: u.model }), ...(u.isAutoCompactEnabled && u.autoCompactThreshold > 0 && { compactAt: u.autoCompactThreshold }), ...(Object.keys(parts).length && { parts }), ...(tools.length && { tools: tools.filter((t: { tokens: number }) => t.tokens > 0) }), ...(said > 0 && { said }),
    ...(buffer > 0 && { buffer }), ...((later.mcp || later.system) && { later }), lists: claudeLists(u, cwd) }
}

/** The same for a conversation at rest. The CLI opens it, tells, and closes again: no model, no hooks. It notes the cost so far in its record, as it does whenever it closes. */
export async function restingContext(executable: string, session: AgentSession, limit?: number) {
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const inbox = new ClaudeInbox(), controller = new AbortController(), timer = setTimeout(() => controller.abort(), 20_000)
  const run = query({ prompt: inbox.messages(), options: {
    pathToClaudeCodeExecutable: executable, cwd: session.cwd, env: cliEnvironment(executable, await executablePaths()), abortController: controller,
    resume: session.providerSessionId, ...(session.model && { model: session.model }), settingSources: ['user', 'project', 'local'], settings: { disableAllHooks: true, ...(limit && { autoCompactWindow: limit }) },
    systemPrompt: { type: 'preset', preset: 'claude_code', append: WORKSPACE_INSTRUCTIONS }, canUseTool: async () => ({ behavior: 'deny', message: '只读取用量' }),
  } })
  try { const use = claudeContext(await run.getContextUsage({ detail: 'summary' }), session.cwd); return use && { ...use, ...(limit && { limit }) } }
  finally { clearTimeout(timer); inbox.close(); run.close() }
}

/** The SDK handles Claude's control protocol; execution still uses the user's installed CLI. */
export async function runClaude(executable: string, session: AgentSession, prompt: string, sink: AgentSink, signal: AbortSignal, references: AgentReference[] = [], media?: MediaToolBridge,browser?:AgentBrowser, _retry = false, env?: NodeJS.ProcessEnv, { compact = false, limit, shrink, folder }: { compact?: boolean; /** Tokens to work within before it compacts by itself. */ limit?: number; shrink?: Shrink; /** Files of the skill of this turn. Reading them needs no approval. */ folder?: string } = {}): Promise<void> {
  const { query, createSdkMcpServer } = await import('@anthropic-ai/claude-agent-sdk')
  if (signal.aborted) throw new Error('任务已停止')
  const controller = new AbortController()
  const inbox = new ClaudeInbox(shrink)
  const abort = () => { inbox.close(); controller.abort() }
  signal.addEventListener('abort', abort, { once: true })
  let stderr = ''
  let receivedResult = false
  const textMessages = new ClaudeTextMessages(sink.message)
  const resumed = session.providerSessionId
  let turn: ModelTokens = {}, model = '', context = 0
  const tools = new Map<string, { name: string; title: string; input: string; step?: ToolStep }>()
  // What the last call held, answer included. What the next one holds more is what the tools gave back in between.
  let held = 0
  const results = new Map<string, number>()
  // The browser shows its own steps. Their ids, in the order the tools answered.
  const steps: string[] = []
  await inbox.push(session.providerSessionId ?? '', prompt, references, randomUUID())
  const mediaServer = media ? createSdkMcpServer({name:'canvas_media',version:'1.0.0',tools:(media.tools ?? Object.entries(schemas).map(([name,schema])=>({name,description:descriptions[name as keyof typeof descriptions],shape:schema.shape}))).map(({name,description,shape})=>({name,description,inputSchema:shape,handler:async(args:unknown)=>{const result=await media.call(name,args);return {content:[{type:'text' as const,text:result.text},...[...(result.image?[result.image]:[]),...(result.images??[])].map(data=>({type:'image' as const,data,mimeType:'image/jpeg'}))],isError:!result.success}}}))}) : undefined
  const webTools = browserTools(browser)
  const isBrowserTool = (name?: string) => webTools.some(({ spec }) => name === 'mcp__canvas_browser__' + spec.name)
  const browserServer = webTools.length ? createSdkMcpServer({
    name: 'canvas_browser', version: '1.0.0',
    tools: webTools.map(({ spec, shape, call }) => ({
      name: spec.name, description: spec.description, inputSchema: shape,
      handler: async (args: unknown) => {
        const result: { success: boolean; text: string; image?: string; step?: string } = await call(args)
        if (result.step) steps.push(result.step)
        return { content: [{ type: 'text' as const, text: result.text }, ...(result.image ? [{ type: 'image' as const, data: result.image, mimeType: 'image/jpeg' }] : [])], isError: !result.success }
      },
    })),
  }) : undefined
  const run = query({ prompt: inbox.messages(), options: {
    pathToClaudeCodeExecutable: executable,
    cwd: session.cwd,
    env: env ?? cliEnvironment(executable, await executablePaths()),
    abortController: controller,
    resume: session.providerSessionId,
    ...(session.model && { model: session.model }),
    ...(session.effort && { effort: session.effort as EffortLevel }),
    settingSources: ['user', 'project', 'local'],
    // For this run only. The person's own settings of the CLI stay as they are.
    ...(limit && { settings: { autoCompactWindow: limit } }),
    ...(folder && { additionalDirectories: [folder] }),
    permissionMode: 'default',
    includePartialMessages: true,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: WORKSPACE_INSTRUCTIONS + (media?'\n\n'+(media.instructions??MEDIA_INSTRUCTIONS):'') + browserPrompt(browser) },
    mcpServers:{...(mediaServer?{canvas_media:mediaServer}:{}),...(browserServer?{canvas_browser:browserServer}:{})},
    stderr: data => { stderr = (stderr + data).slice(-4000) },
    canUseTool: async (name, input) => {
      if (signal.aborted) return { behavior: 'deny', message: '用户已停止任务' }
      if (isBrowserTool(name))
        return { behavior: 'allow', updatedInput: input }
      if (media && name.startsWith('mcp__canvas_media__') && media.specs.some(spec=>name==='mcp__canvas_media__'+spec.name)) return {behavior:'allow',updatedInput:input}
      // Normal file creation/editing is the user's request. Resolve symlinks before
      // auto-accepting; commands and changes outside cwd still get a visible decision.
      if (['Write', 'Edit', 'NotebookEdit'].includes(name)) {
        const path = input.file_path ?? input.notebook_path
        if (typeof path === 'string' && await scopedPath(session.cwd, path)) return { behavior: 'allow', updatedInput: input }
      }
      if (name === 'AskUserQuestion' && Array.isArray(input.questions)) {
        // Claude Code always lets the person answer in their own words as well.
        const questions: AgentQuestion[] = input.questions.map((q: any, index: number) => ({ id: String(index), question: String(q.question), ...(typeof q.header === 'string' && q.header && { header: q.header.slice(0, 40) }),
          multiple: !!q.multiSelect, other: true, options: Array.isArray(q.options) ? q.options.map(agentOption).filter(Boolean) : [] }))
        const response = await sink.request({ kind: 'question', title: 'Claude Code 需要补充信息', detail: '', questions })
        if (!response.approved) return { behavior: 'deny', message: '用户跳过了问题，请根据现有信息继续或在对话里说明限制。' }
        return { behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(questions.map(q => [q.question, (response.answers?.[q.id] ?? []).join(', ')])) } }
      }
      const response = await sink.request(claudeApproval(name, input))
      return response.approved ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: '用户拒绝了本次操作。' }
    },
  } })
  // Counted by the CLI from what it has. It asks no model and takes a few milliseconds.
  let looking: Promise<void> | undefined, looked = false, full: number | undefined
  const started = Date.now()
  const look = (settled = false) => looking = Promise.race([
    run.getContextUsage({ detail: 'summary' }).then(u => { const use = claudeContext(u, session.cwd); if (use && !signal.aborted) { looked = true; sink.context?.({ ...use, ...(limit && { limit }), ...(full && { full }) }, settled) } }),
    // Nobody waits for long, least of all a turn that is over.
    new Promise<void>(done => setTimeout(done, 3000).unref()),
  ]).catch(() => { /* An older CLI does not tell. The total still comes with the result. */ }).finally(() => { looking = undefined })
  try {
    sink.onSteer?.((text, refs, id) => inbox.push(session.providerSessionId ?? '', text, refs, id))
    for await (const event of run) {
      if (signal.aborted) break
      const data = event as any
      if (data.session_id) sink.sessionId(data.session_id)
      if (data.type === 'system' && data.subtype === 'init') {
        if (typeof data.model === 'string' && data.model) sink.model?.(data.model)
        sink.activity('Claude Code 正在处理任务')
      }
      if (data.type === 'system' && data.subtype === 'status') {
        if (data.status === 'compacting') sink.activity('正在压缩会话，腾出上下文')
        // On its own, the CLI knows how to go on without. Only somebody who asked for it has to hear.
        if (compact && data.compact_result === 'failed') throw new Error(data.compact_error || '没有压缩成功')
      }
      if (data.type === 'system' && data.subtype === 'compact_boundary') { held = 0; results.clear(); sink.compacted?.(data.compact_metadata?.trigger === 'auto') }
      if (data.type === 'stream_event' && !data.parent_tool_use_id) {
        const { type, message, usage } = data.event
        if (type === 'message_start' && message?.usage) {
          const { input } = count(message.usage), added = held && input - held
          if (added > 0 && results.size) {
            const shares = shareTokens(added, [...results.values()])
            sink.cost?.(Object.fromEntries([...results.keys()].map((id, i) => [id, shares[i]])))
          }
          results.clear()
        }
        if (type === 'message_delta' && usage) { const all = count(usage); if (all.input) held = all.input + all.output }
      }
      if (data.type === 'stream_event') {
        textMessages.stream(data.event)
      }
      if (data.type === 'assistant') {
        if (data.error) throw new Error(data.message?.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n') || data.error)
        textMessages.complete(data.message)
        if (!data.parent_tool_use_id && data.message?.usage) {
          model = data.message.model ?? model
          const used = count(data.message.usage)
          context = used.input + used.output
        }
        for (const block of data.message?.content ?? []) {
          if (block.type === 'tool_use') {
            const { name } = block
            const title = claudeToolTitle(name)
            const input = claudeToolInput(name, block.input)
            const step = claudeStep(name, block.input)
            tools.set(block.id, { name, title, input, step })
            // A question shows as its card, then as the answered record in the conversation, not as a raw tool step.
            if (isBrowserTool(name) || name === 'AskUserQuestion') continue
            sink.tool(block.id, title, input, 'running', {
              paths: block.input?.file_path ? [block.input.file_path] : [],
              command: name === 'Bash' ? block.input?.command : undefined
            }, undefined, step)
            sink.activity(stepActivity(step, session.cwd) ?? (title === '修改文件' ? '正在写入文件' : title === '运行命令' ? '正在运行命令' : `正在使用 ${title}`))
          }
        }
      }
      if (data.type === 'user') for (const block of data.message?.content ?? []) {
        if (block.type !== 'tool_result') continue
        const tool = tools.get(block.tool_use_id)
        const output = claudeToolOutput(block.content), pictures = toolImages(block.content)
        if (!data.parent_tool_use_id) results.set(isBrowserTool(tool?.name) ? steps.shift() ?? block.tool_use_id : block.tool_use_id, output.length + pictures.length * pictureSize + 1)
        if (isBrowserTool(tool?.name) || tool?.name === 'AskUserQuestion') continue
        const step = tool?.step && (tool.input && output ? { ...tool.step, outputAt: tool.input.length + 2 } : tool.step)
        sink.tool(block.tool_use_id, tool?.title ?? '工具结果', [tool?.input, output].filter(Boolean).join('\n\n'), block.is_error ? 'failed' : 'completed', undefined, pictures, step)
      }
      if (data.type === 'user' && !data.parent_tool_use_id && !looking) void look()
      if (data.type === 'result') {
        receivedResult = true
        // Totals of the whole conversation. A failed turn has used tokens as well.
        const totals: ModelTokens = Object.fromEntries(Object.entries<any>(data.modelUsage ?? {}).map(([id, u]) => [u.canonicalModel ?? id,
          { input: (u.inputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0), cached: u.cacheReadInputTokens ?? 0, output: u.outputTokens ?? 0 }]))
        if (Object.keys(totals).length && data.session_id) {
          const main = data.modelUsage[model], name = main?.canonicalModel ?? (model || Object.keys(totals)[0])
          turn = { [name]: addTokens(turn[name] ?? noTokens(), count(data.usage)) }
          sink.usage?.({ models: totals, thread: data.session_id, from: resumed, turn, ...(context && !looked && main?.contextWindow && { context: { used: context, window: main.contextWindow } }) })
        }
        // The model's own size comes with the result only, whatever limit the CLI works with.
        full = Number(data.modelUsage?.[model]?.contextWindow) || undefined
        await looking
        await look(!!context && Date.now() - started > settling)
        // The turn is over, though the CLI may keep running (background commands).
        // Later messages wait in the queue for the next turn instead of failing.
        if (!data.queued_turn_count) { inbox.close(); sink.onSteer?.() }
        // Claude Code names the conversation during its first turn, in the transcript.
        if (data.session_id && sink.title) await claudeTitle(data.session_id, session.cwd).then(title => title && sink.title?.(title), () => {})
        if (data.is_error || data.subtype !== 'success') throw new Error(data.errors?.join('\n') || data.result || 'Claude Code 未完成任务')
        if (Array.isArray(data.permission_denials) && data.permission_denials.length) sink.tool('permission-denials', '部分操作未获授权', data.permission_denials.map((d: any) => d.tool_name).join('、'), 'failed')
      }
    }
    if (!receivedResult && !signal.aborted) throw new Error(`Claude Code 未返回完成结果${stderr ? '\n' + stderr : ''}`)
  } finally { inbox.close(); signal.removeEventListener('abort', abort); run.close() }
}
