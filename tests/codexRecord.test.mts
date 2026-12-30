import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodexRecord, guessTokens } from '../src/main/agents/codexRecord.ts'
import { contextDetail, type ContextUse } from '../src/core/usage.ts'

const item = (payload: object) => ({ timestamp: '2026-12-30T00:00:00.000Z', type: 'response_item', payload })
const text = (role: string, ...texts: string[]) => ({ type: 'message', role, content: texts.map(text => ({ type: 'input_text', text })) })
let total = 0
const measured = (used: number, again = false) => ({ timestamp: '', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: again ? total : total += used }, last_token_usage: { total_tokens: used }, model_context_window: 258400 } } })
const skills = '<skills_instructions>\n### Skill roots\n- `r0` = `/x`\n- dataviz: Draw charts. (file: r0/dataviz/SKILL.md)\n- 分镜: 写分镜。 (file: r0/fj/SKILL.md)\n</skills_instructions>'
const tools = { type: 'additional_tools', role: 'developer', tools: [{ type: 'namespace', name: 'functions', tools: [{ name: 'exec', description: 'x'.repeat(4000) }] }, { type: 'namespace', name: 'mcp__my_docs', tools: [{ name: 'read', description: 'y'.repeat(400) }] }] }
const start = [tools, text('developer', 'p'.repeat(2000), skills), text('user', '# AGENTS.md instructions for /p/docs\n\n' + 'a'.repeat(400)), text('user', '<environment_context>\n</environment_context>')]

async function record(t: { after(fn: () => unknown): void }) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'bohu-record-')), path = join(dir, 'r.jsonl')
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await fs.writeFile(path, '')
  const r = new CodexRecord(path, '/p')
  return { r, path, add: async (...lines: object[]) => { await fs.appendFile(path, lines.map(l => JSON.stringify(l) + '\n').join('')); await r.read(); return r.detail() } }
}
const all = (parts: ContextUse['parts']) => Object.values(parts!).reduce((a, b) => a + b, 0)

test('what fills a Codex context follows from its record, corrected by what each call measured', async t => {
  const { r, add, path } = await record(t)
  assert.equal(await add(...start.map(item)), undefined, 'nothing before the first call')
  const first = (await add(item(text('user', '读剧本')), item({ type: 'custom_tool_call', name: 'exec', input: 'cat a' }), measured(3000)))!
  assert.equal(r.window, 258400); assert.ok(Math.abs(all(first.parts) - 3000) < 6)
  assert.ok(first.parts!.tools! > first.parts!.prompt! && first.parts!.prompt! > first.parts!.memory!)
  assert.deepEqual(first.lists!.tools!.map(i => i.name), ['exec']); assert.deepEqual(first.lists!.mcp!.map(i => [i.name, i.from]), [['read', 'my docs']])
  assert.deepEqual(first.lists!.skills!.map(i => i.name).sort(), ['dataviz', '分镜']); assert.deepEqual(first.lists!.memory!.map(i => [i.name, i.from]), [['AGENTS.md', 'docs']])
  // A result that is really much smaller or larger than it looks takes what was measured. A picture is the usual case.
  const second = (await add(item({ type: 'custom_tool_call_output', output: [{ type: 'input_image', image_url: 'data:' + 'z'.repeat(9000) }] }), { type: 'event_msg', payload: { type: 'item_completed', item: 'z'.repeat(9000) } }, measured(3900)))!
  assert.ok(Math.abs(second.parts!.results! - first.parts!.results! - 900) < 3); assert.equal(second.parts!.tools, first.parts!.tools)
  // The end of a line may not be written yet.
  const line = JSON.stringify(item({ type: 'function_call_output', output: '结果'.repeat(800) })) + '\n' + JSON.stringify(measured(5100)) + '\n', cut = Buffer.from(line).subarray(0, 500)
  await fs.appendFile(path, cut); await r.read(); assert.equal(r.used, 3900)
  await fs.appendFile(path, Buffer.from(line).subarray(500)); await r.read()
  assert.equal(r.used, 5100); assert.ok(Math.abs(r.detail()!.parts!.results! - second.parts!.results! - 1200) < 3)
  // Steps that were measured in the conversation win over the record, and are named.
  const use = { used: 5100, window: 258400, ...r.detail() }, steps = contextDetail(use, [{ role: 'tool', title: '读取文件', tokens: 2100 }])
  assert.deepEqual(steps.tools, [{ name: '读取文件', tokens: 2100 }]); assert.ok(steps.parts.results! >= 2100)
})
test('a compaction leaves the summary, and what is always there keeps its size', async t => {
  const { r, add } = await record(t)
  const before = (await add(...start.map(item), item(text('user', '读剧本')), item({ type: 'custom_tool_call_output', output: 'r'.repeat(40000) }), measured(9000)))!
  const summary = { type: 'compacted', payload: { message: '', replacement_history: [...start, text('user', '读剧本'), { type: 'compaction', encrypted_content: 'e'.repeat(5000) }] } }
  const fixed = before.parts!.tools! + before.parts!.mcp! + before.parts!.prompt! + before.parts!.skills! + before.parts!.memory!
  // Codex guesses at first, and measures with the next call.
  for (const line of [measured(fixed + 3000, true), measured(fixed + 1000)]) {
    const now = (await add(...(line.payload.info.last_token_usage.total_tokens === fixed + 3000 ? [summary] : []), line))!
    assert.equal(now.parts!.results, undefined); assert.ok(Math.abs(now.parts!.tools! - before.parts!.tools!) < 3)
    assert.ok(Math.abs(now.parts!.talk! - (r.used - fixed)) < 6)
  }
})
test('a record that does not add up says nothing', async t => {
  const { add } = await record(t)
  assert.equal(await add(item(text('user', 'hi')), measured(20000)), undefined)
  assert.equal(guessTokens('灯塔abcd'), 2.5)
})
