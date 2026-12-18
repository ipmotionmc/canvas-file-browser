import { browserPrompt, browserTools, type AgentBrowser } from './browserTools'
import type { AgentReference, AgentSession, AgentSink } from '@core/agent'
import { cliEnvironment, executablePaths } from './discovery'
import { scopedPath } from './files'
import { WORKSPACE_INSTRUCTIONS } from './codex'
import { claudeInput, imageReferences } from './imageInput'
import { ClaudeTextMessages } from './claudeText'
import { MEDIA_INSTRUCTIONS, schemas, descriptions, type MediaToolBridge } from '../media/contracts'

/** The SDK handles Claude's control protocol; execution still uses the user's installed CLI. */
export async function runClaude(executable: string, session: AgentSession, prompt: string, sink: AgentSink, signal: AbortSignal, references: AgentReference[] = [], media?: MediaToolBridge,browser?:AgentBrowser, _retry = false, env?: NodeJS.ProcessEnv): Promise<void> {
  const { query, createSdkMcpServer } = await import('@anthropic-ai/claude-agent-sdk')
  if (signal.aborted) throw new Error('任务已停止')
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  let stderr = ''
  let receivedResult = false
  const textMessages = new ClaudeTextMessages(sink.message)
  const tools = new Map<string, { title: string; input: string }>()
  const message = await claudeInput(prompt, references)
  const mediaServer = media ? createSdkMcpServer({name:'canvas_media',version:'1.0.0',tools:Object.entries(schemas).map(([name,schema])=>({name,description:descriptions[name as keyof typeof descriptions],inputSchema:schema.shape,handler:async(args:unknown)=>{const result=await media.call(name,args);return {content:[{type:'text' as const,text:result.text}],isError:!result.success}}}))}) : undefined
  const webTools = browserTools(browser)
  const isBrowserTool = (name?: string) => webTools.some(({ spec }) => name === 'mcp__canvas_browser__' + spec.name)
  const browserServer = webTools.length ? createSdkMcpServer({
    name: 'canvas_browser', version: '1.0.0',
    tools: webTools.map(({ spec, shape, call }) => ({
      name: spec.name, description: spec.description, inputSchema: shape,
      handler: async (args: unknown) => {
        const result = await call(args)
        return { content: [{ type: 'text' as const, text: result.text }], isError: !result.success }
      },
    })),
  }) : undefined
  async function* messages(): AsyncGenerator<import('@anthropic-ai/claude-agent-sdk').SDKUserMessage> { yield { type:'user', session_id:session.providerSessionId ?? '', parent_tool_use_id:null, message:{ role:'user', content:message } } }
  const run = query({ prompt: browserServer || mediaServer || imageReferences(references).length ? messages() : prompt, options: {
    pathToClaudeCodeExecutable: executable,
    cwd: session.cwd,
    env: env ?? cliEnvironment(executable, await executablePaths()),
    abortController: controller,
    resume: session.providerSessionId,
    settingSources: ['user', 'project', 'local'],
    permissionMode: 'default',
    includePartialMessages: true,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: WORKSPACE_INSTRUCTIONS + (media?'\n\n'+MEDIA_INSTRUCTIONS:'') + browserPrompt(browser) },
    mcpServers:{...(mediaServer?{canvas_media:mediaServer}:{}),...(browserServer?{canvas_browser:browserServer}:{})},
    stderr: data => { stderr = (stderr + data).slice(-4000) },
    canUseTool: async (name, input) => {
      if (signal.aborted) return { behavior: 'deny', message: '用户已停止任务' }
      if (isBrowserTool(name))
        return { behavior: 'allow', updatedInput: input }
      if (media && name.startsWith('mcp__canvas_media__') && Object.hasOwn(schemas,name.slice('mcp__canvas_media__'.length))) return {behavior:'allow',updatedInput:input}
      // Normal file creation/editing is the user's request. Resolve symlinks before
      // auto-accepting; commands and changes outside cwd still get a visible decision.
      if (['Write', 'Edit', 'NotebookEdit'].includes(name)) {
        const path = input.file_path ?? input.notebook_path
        if (typeof path === 'string' && await scopedPath(session.cwd, path)) return { behavior: 'allow', updatedInput: input }
      }
      if (name === 'AskUserQuestion' && Array.isArray(input.questions)) {
        const questions = input.questions.map((q: any, index: number) => ({ id: String(index), question: String(q.question), multiple: !!q.multiSelect, options: Array.isArray(q.options) ? q.options.map((o: any) => String(o.label)) : [] }))
        const response = await sink.request({ kind: 'question', title: 'Claude Code 需要补充信息', detail: '', questions })
        if (!response.approved) return { behavior: 'deny', message: '用户跳过了问题，请根据现有信息继续或在对话里说明限制。' }
        return { behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(questions.map(q => [q.question, (response.answers?.[q.id] ?? []).join(', ')])) } }
      }
      const response = await sink.request({ kind: 'approval', autoEligible: name === 'Bash', title: `Claude Code 请求使用 ${name}`, detail: JSON.stringify(input, null, 2).slice(0, 30000) })
      return response.approved ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: '用户拒绝了本次操作。' }
    },
  } })
  try {
    for await (const event of run) {
      if (signal.aborted) break
      const data = event as any
      if (data.session_id) sink.sessionId(data.session_id)
      if (data.type === 'system' && data.subtype === 'init') sink.activity('Claude Code 正在处理任务')
      if (data.type === 'stream_event') {
        textMessages.stream(data.event)
      }
      if (data.type === 'assistant') {
        if (data.error) throw new Error(data.message?.content?.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n') || data.error)
        textMessages.complete(data.message)
        for (const block of data.message?.content ?? []) {
          if (block.type === 'tool_use') {
            const title = block.name
            const input = JSON.stringify(block.input, null, 2)
            tools.set(block.id, { title, input })
            if (isBrowserTool(title)) continue
            sink.tool(block.id, title, input, 'running', {
              paths: block.input?.file_path ? [block.input.file_path] : [],
              command: title === 'Bash' ? block.input?.command : undefined
            })
            sink.activity(['Write', 'Edit'].includes(title) ? '正在写入文件' : `正在使用 ${title}`)
          }
        }
      }
      if (data.type === 'user') for (const block of data.message?.content ?? []) {
        if (block.type !== 'tool_result') continue
        const tool = tools.get(block.tool_use_id)
        if (isBrowserTool(tool?.title)) continue
        const output = typeof block.content === 'string' ? block.content : JSON.stringify(block.content)
        sink.tool(block.tool_use_id, tool?.title ?? '工具结果', [tool?.input, output].filter(Boolean).join('\n\n'), block.is_error ? 'failed' : 'completed')
      }
      if (data.type === 'result') {
        receivedResult = true
        if (data.is_error || data.subtype !== 'success') throw new Error(data.errors?.join('\n') || data.result || 'Claude Code 未完成任务')
        if (Array.isArray(data.permission_denials) && data.permission_denials.length) sink.tool('permission-denials', '部分操作未获授权', data.permission_denials.map((d: any) => d.tool_name).join('、'), 'failed')
      }
    }
    if (!receivedResult && !signal.aborted) throw new Error(`Claude Code 未返回完成结果${stderr ? '\n' + stderr : ''}`)
  } finally { signal.removeEventListener('abort', abort); run.close() }
}
