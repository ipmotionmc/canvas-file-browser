import type { EffortLevel } from '@anthropic-ai/claude-agent-sdk'
import { browserPrompt, browserTools, type AgentBrowser } from './browserTools'
import type { AgentReference, AgentSession, AgentSink, ToolStep } from '@core/agent'
import { claudeStep, stepActivity } from '@core/toolStep'
import { addTokens, noTokens, type ModelTokens } from '@core/usage'
import { cliEnvironment, executablePaths } from './discovery'
import { scopedPath } from './files'
import { WORKSPACE_INSTRUCTIONS } from './codex'
import { ClaudeInbox } from './claudeInbox'
import { randomUUID } from 'node:crypto'
import { ClaudeTextMessages } from './claudeText'
import { claudeApproval, claudeToolInput, claudeToolOutput, claudeToolTitle } from './claudeTools'
import { toolImages } from './toolImages'
import { claudeTitle } from './titles'
import { MEDIA_INSTRUCTIONS, schemas, descriptions, type MediaToolBridge } from '../media/contracts'

const count = (u: any) => ({ input: (Number(u?.input_tokens) || 0) + (Number(u?.cache_read_input_tokens) || 0) + (Number(u?.cache_creation_input_tokens) || 0), cached: Number(u?.cache_read_input_tokens) || 0, output: Number(u?.output_tokens) || 0 })

/** The SDK handles Claude's control protocol; execution still uses the user's installed CLI. */
export async function runClaude(executable: string, session: AgentSession, prompt: string, sink: AgentSink, signal: AbortSignal, references: AgentReference[] = [], media?: MediaToolBridge,browser?:AgentBrowser, _retry = false, env?: NodeJS.ProcessEnv): Promise<void> {
  const { query, createSdkMcpServer } = await import('@anthropic-ai/claude-agent-sdk')
  if (signal.aborted) throw new Error('任务已停止')
  const controller = new AbortController()
  const inbox = new ClaudeInbox()
  const abort = () => { inbox.close(); controller.abort() }
  signal.addEventListener('abort', abort, { once: true })
  let stderr = ''
  let receivedResult = false
  const textMessages = new ClaudeTextMessages(sink.message)
  const resumed = session.providerSessionId
  let turn: ModelTokens = {}, model = '', context = 0
  const tools = new Map<string, { name: string; title: string; input: string; step?: ToolStep }>()
  await inbox.push(session.providerSessionId ?? '', prompt, references, randomUUID())
  const mediaServer = media ? createSdkMcpServer({name:'canvas_media',version:'1.0.0',tools:(media.tools ?? Object.entries(schemas).map(([name,schema])=>({name,description:descriptions[name as keyof typeof descriptions],shape:schema.shape}))).map(({name,description,shape})=>({name,description,inputSchema:shape,handler:async(args:unknown)=>{const result=await media.call(name,args);return {content:[{type:'text' as const,text:result.text}],isError:!result.success}}}))}) : undefined
  const webTools = browserTools(browser)
  const isBrowserTool = (name?: string) => webTools.some(({ spec }) => name === 'mcp__canvas_browser__' + spec.name)
  const browserServer = webTools.length ? createSdkMcpServer({
    name: 'canvas_browser', version: '1.0.0',
    tools: webTools.map(({ spec, shape, call }) => ({
      name: spec.name, description: spec.description, inputSchema: shape,
      handler: async (args: unknown) => {
        const result: { success: boolean; text: string; image?: string } = await call(args)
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
        const questions = input.questions.map((q: any, index: number) => ({ id: String(index), question: String(q.question), multiple: !!q.multiSelect, options: Array.isArray(q.options) ? q.options.map((o: any) => String(o.label)) : [] }))
        const response = await sink.request({ kind: 'question', title: 'Claude Code 需要补充信息', detail: '', questions })
        if (!response.approved) return { behavior: 'deny', message: '用户跳过了问题，请根据现有信息继续或在对话里说明限制。' }
        return { behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(questions.map(q => [q.question, (response.answers?.[q.id] ?? []).join(', ')])) } }
      }
      const response = await sink.request(claudeApproval(name, input))
      return response.approved ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: '用户拒绝了本次操作。' }
    },
  } })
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
            if (isBrowserTool(name)) continue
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
        if (isBrowserTool(tool?.name)) continue
        const output = claudeToolOutput(block.content)
        const step = tool?.step && (tool.input && output ? { ...tool.step, outputAt: tool.input.length + 2 } : tool.step)
        sink.tool(block.tool_use_id, tool?.title ?? '工具结果', [tool?.input, output].filter(Boolean).join('\n\n'), block.is_error ? 'failed' : 'completed', undefined, toolImages(block.content), step)
      }
      if (data.type === 'result') {
        receivedResult = true
        // Totals of the whole conversation. A failed turn has used tokens as well.
        const totals: ModelTokens = Object.fromEntries(Object.entries<any>(data.modelUsage ?? {}).map(([id, u]) => [u.canonicalModel ?? id,
          { input: (u.inputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0), cached: u.cacheReadInputTokens ?? 0, output: u.outputTokens ?? 0 }]))
        if (Object.keys(totals).length && data.session_id) {
          const main = data.modelUsage[model], name = main?.canonicalModel ?? (model || Object.keys(totals)[0])
          turn = { [name]: addTokens(turn[name] ?? noTokens(), count(data.usage)) }
          sink.usage?.({ models: totals, thread: data.session_id, from: resumed, turn, ...(context && main?.contextWindow && { context: { used: context, window: main.contextWindow } }) })
        }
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
