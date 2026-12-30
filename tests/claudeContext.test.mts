import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentSession, AgentSink } from '../src/core/agent.ts'
import { contextDetail } from '../src/core/usage.ts'
import { claudeContext, runClaude } from '../src/main/agents/claude.ts'

/** The adapter with the real SDK, and a stand-in for the CLI that says these lines after the first message. */
async function cli(t: { after(fn: () => unknown): void }, lines: object[], answers = '{}') {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-claude-'))), path = join(dir, 'claude')
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await fs.writeFile(path, `#!${process.execPath}
const send = data => console.log(JSON.stringify({ session_id: 's', parent_tool_use_id: null, ...data }))
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const data = JSON.parse(line), answer = data.request?.subtype === 'get_context_usage' ? ${answers} : {}
  if (data.type === 'control_request' && answer) send({ type: 'control_response', response: { subtype: 'success', request_id: data.request_id, response: answer } })
  if (data.type === 'user') for (const line of ${JSON.stringify(lines)}) send(line)
})`, { mode: 0o700 })
  const session = { id: 'x', provider: 'claude', cwd: dir, messages: [], requests: [], changes: [] } as unknown as AgentSession
  const told = { cost: {} as Record<string, number>, texts: [] as string[], compacted: [] as boolean[], contexts: 0 }
  const sink: AgentSink = { sessionId() {}, tool() {}, activity() {}, message: (_id, text) => { told.texts.push(text) }, request: async () => ({ approved: false }),
    cost: tokens => { Object.assign(told.cost, tokens) }, compacted: automatic => { told.compacted.push(automatic) }, context: () => { told.contexts++ } }
  const run = (options?: { compact?: boolean }, browser?: unknown) => runClaude(path, session, options?.compact ? '/compact' : '写', sink, new AbortController().signal, [], undefined, browser as never, false, undefined, options)
  return { run, told }
}
const usage = (input: number, output = 0) => ({ input_tokens: input, output_tokens: output })
const event = (value: object) => ({ type: 'stream_event', event: value })
const call = (id: string, name: string) => ({ type: 'assistant', message: { id: 'm' + id, model: 'opus', usage: usage(1), content: [{ type: 'tool_use', id, name, input: {} }] } })
const result = (...ids: [string, unknown][]) => ({ type: 'user', message: { content: ids.map(([tool_use_id, content]) => ({ type: 'tool_result', tool_use_id, content })) } })
const reply = { type: 'assistant', message: { id: 'end', model: 'opus', usage: usage(1), content: [{ type: 'text', text: '好了' }] } }
const done = { type: 'result', subtype: 'success', is_error: false, result: '好了', queued_turn_count: 0, usage: usage(1), modelUsage: {} }
const failed = { type: 'system', subtype: 'status', status: null, compact_result: 'failed', compact_error: '网络中断' }

test('a turn goes on when the CLI could not compact by itself, but somebody who asked for it hears', async t => {
  const own = await cli(t, [{ type: 'system', subtype: 'status', status: 'compacting' }, failed, reply, done])
  await own.run(); assert.deepEqual(own.told.texts, ['好了']); assert.deepEqual(own.told.compacted, [])
  const asked = await cli(t, [failed, done])
  await assert.rejects(asked.run({ compact: true }), /网络中断/)
})
test('a turn ends although the CLI does not say how full the context is', async t => {
  const { run, told } = await cli(t, [reply, done], 'null'), start = Date.now()
  await run(); assert.ok(Date.now() - start < 9000); assert.equal(told.contexts, 0); assert.deepEqual(told.texts, ['好了'])
})
test('what results add is shared by all of them, the browser with its own steps included', async t => {
  const { run, told } = await cli(t, [
    event({ type: 'message_start', message: { usage: usage(1000) } }), call('read', 'Read'), call('page', 'mcp__canvas_browser__douyin_workspace'), event({ type: 'message_delta', usage: usage(1000, 50) }),
    result(['read', 'x'.repeat(99)], ['page', [{ type: 'text', text: '' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGk=' } }]]),
    // A subagent has a context of its own.
    { ...event({ type: 'message_start', message: { usage: usage(90) } }), parent_tool_use_id: 'read' },
    event({ type: 'message_start', message: { usage: usage(4050) } }), reply, done])
  await run(undefined, Object.assign(async () => ({ success: true, text: '' }), {}))
  const { read, page } = told.cost
  assert.equal(read + page, 3000); assert.ok(read < 100, 'a short file does not pay for the picture beside it')
})
test('the CLI\'s account of its context, with names, and what is outside of it kept apart', () => {
  const use = claudeContext({ totalTokens: 100, maxTokens: 1000, isAutoCompactEnabled: true, autoCompactThreshold: 900,
    categories: [{ id: 'system_prompt', kind: 'used', tokens: 10 }, { id: 'mcp_tools', kind: 'used', tokens: 5 }, { id: 'news', kind: 'used', tokens: 2 }, { id: 'messages', kind: 'used', tokens: 83 }, { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 700 }, { id: 'autocompact_buffer', kind: 'buffer', tokens: 100 }, { id: 'free_space', kind: 'free', tokens: 800 }],
    mcpTools: [{ name: 'mcp__canvas_media__canvas_look', serverName: 'canvas_media', tokens: 5, isLoaded: true }, { name: 'mcp__claude_ai_Docs__read', serverName: 'claude_ai_Docs', tokens: 300, isLoaded: false }, { name: 'mcp__claude_ai_Docs__write', serverName: 'claude_ai_Docs', tokens: 400, isLoaded: false }],
    memoryFiles: [{ path: '/p/docs/AGENTS.md', tokens: 1 }, { path: join(homedir(), '.claude', 'CLAUDE.md'), tokens: 2 }, { path: '/p/CLAUDE.md', tokens: 3 }], messageBreakdown: { toolCallTokens: 3, toolResultTokens: 40, toolCallsByType: [] } }, '/p')!
  assert.deepEqual(use.parts, { prompt: 10, mcp: 5, system: 2, talk: 40, results: 43 })
  assert.equal(use.buffer, 100); assert.deepEqual(use.later, { mcp: 700, system: 0 })
  assert.deepEqual(use.lists, { mcp: [{ name: 'canvas_look', from: '唐伯虎', tokens: 5 }], later: [{ name: 'write', from: 'Docs', tokens: 400 }, { name: 'read', from: 'Docs', tokens: 300 }],
    memory: [{ name: 'CLAUDE.md', tokens: 3 }, { name: 'CLAUDE.md', from: join('~', '.claude'), tokens: 2 }, { name: 'AGENTS.md', from: 'docs', tokens: 1 }] })
  assert.deepEqual(claudeContext({ totalTokens: 5, maxTokens: 10 }), { used: 5, window: 10, lists: {} })
})
test('pictures, which the CLI counts by their encoded text, leave the conversation its share', () => {
  const part = (message: object, tools: object[] = []) => claudeContext({ totalTokens: 400, maxTokens: 1000, categories: [{ id: 'system_prompt', kind: 'used', tokens: 70 }, { id: 'messages', kind: 'used', tokens: 330 }],
    messageBreakdown: { toolCallTokens: 10, assistantMessageTokens: 30, userMessageTokens: 5, attachmentTokens: 45, ...message, toolCallsByType: tools } })!
  const use = part({ toolResultTokens: 3400 }, [{ name: 'Read', callTokens: 5, resultTokens: 3350 }, { name: 'Bash', callTokens: 5, resultTokens: 50 }])
  assert.deepEqual(use.parts, { prompt: 70, talk: 80, results: 250 }); assert.equal(use.said, 80)
  assert.deepEqual(use.tools, [{ name: 'Read', tokens: 195 }, { name: 'Bash', tokens: 55 }], 'they add up to the results')
  // Without pictures its figures are kept, and what it cannot place counts as conversation.
  assert.deepEqual(part({ toolResultTokens: 190 }, [{ name: 'Bash', callTokens: 10, resultTokens: 190 }]).parts, { prompt: 70, talk: 130, results: 200 })
  // Steps that were cleared since are still in what was measured.
  assert.deepEqual(contextDetail(use, [{ role: 'tool', title: '读取文件', tokens: 390 }]).parts, { prompt: 70, talk: 80, results: 250 })
})
