import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JsonLines } from '../src/main/agents/transport.ts'
import { pathWithin, scopedPath, snapshotFiles, changedFiles } from '../src/main/agents/files.ts'
import { AgentRepository } from '../src/main/agents/repository.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { agentBusy } from '../src/core/agent.ts'
import { ClaudeTextMessages } from '../src/main/agents/claudeText.ts'
import type { AgentSession, AgentSink } from '../src/core/agent.ts'

async function fixture(t: any) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'cfb-agent-'))
  const root = await fs.realpath(dir)
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return root
}
async function eventually(check: () => boolean) {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)) }
  assert.fail('Expected asynchronous state was not reached')
}

test('Claude final text replaces streamed text even when the SDK omits a thinking block', () => {
  const messages = new Map<string, string>()
  const stream = new ClaudeTextMessages((id, text, delta) => messages.set(id, (delta ? messages.get(id) ?? '' : '') + text))
  stream.stream({ type: 'message_start', message: { id: 'm1' } })
  stream.stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'internal' } })
  stream.stream({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '脚本' } })
  stream.stream({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '已写入' } })
  stream.stream({ type: 'content_block_delta', index: 3, delta: { type: 'text_delta', text: '路径：script.md' } })
  stream.complete({ id: 'm1', content: [{ type: 'text', text: '脚本已写入。' }, { type: 'tool_use' }, { type: 'text', text: '路径：script.md' }] })
  assert.deepEqual([...messages.values()], ['脚本已写入。', '路径：script.md'])
})

test('NDJSON preserves Chinese split inside multibyte chunks and multiple events', () => {
  const values: unknown[] = [], lines = new JsonLines(value => values.push(value))
  const input = Buffer.from('{"delta":"脚本已写入"}\n{"id":2,"result":{}}\r\n')
  for (const byte of input) lines.push(Buffer.from([byte]))
  assert.deepEqual(values, [{ delta: '脚本已写入' }, { id: 2, result: {} }])
  assert.throws(() => new JsonLines(() => {}, 3).push(Buffer.from('12345')), /过大/)
  assert.throws(() => new JsonLines(() => {}).push(Buffer.from('invalid\n')))
})

test('workspace scoping rejects sibling prefixes, parent traversal and symlink escapes', async t => {
  const root = await fixture(t), work = join(root, 'work'), other = join(root, 'outside')
  await fs.mkdir(work); await fs.mkdir(other)
  await fs.symlink(other, join(work, 'escape'))
  assert.equal(pathWithin(work, work + '-other/file.md'), false)
  assert.equal(await scopedPath(work, '../outside/story.md'), false)
  assert.equal(await scopedPath(work, 'escape/new/story.md'), false)
  assert.equal(await scopedPath(work, 'new/story.md'), true)
})

test('file reconciliation detects native script changes and never invents removals after partial scans', async t => {
  const root = await fixture(t)
  await fs.writeFile(join(root, 'old.md'), 'old')
  await fs.writeFile(join(root, 'delete.csv'), 'id,title')
  const before = await snapshotFiles(root)
  await fs.writeFile(join(root, 'old.md'), 'new')
  await fs.unlink(join(root, 'delete.csv'))
  await fs.mkdir(join(root, '分镜'))
  await fs.writeFile(join(root, '分镜', 'script.csv'), 'id,title\n1,开场')
  await fs.writeFile(join(root, 'layout.json'), '{}')
  const after = await snapshotFiles(root)
  assert.deepEqual(changedFiles(before, after).map(file => [file.name, file.kind]).sort(), [['delete.csv', 'deleted'], ['old.md', 'modified'], ['script.csv', 'added']])
  assert.equal(changedFiles(before, { files: new Map(), partial: true }).length, 0)
  assert.equal(changedFiles({ files: new Map(), partial: true }, after).length, 0)
})

test('atomic session saves preserve the latest completed turn, recover interrupted work, and reject corrupt data', async t => {
  const root = await fixture(t), repo = new AgentRepository(join(root, 'sessions.json'))
  const session: AgentSession = { id: 'a', title: 'test', provider: 'codex', cwd: root, status: 'running', activity: 'running', createdAt: 1, updatedAt: 1, messages: [], changes: [], requests: [{ id: 'secret', kind: 'approval', title: 'ask', detail: 'do not persist' }] }
  await repo.save([session])
  assert.equal((await repo.load())[0].status, 'stopped')
  assert.deepEqual((await repo.load())[0].requests, [])
  const first = repo.save([session]); session.status = 'completed'; session.providerSessionId = 'native-session'; const last = repo.save([session])
  await Promise.all([first, last])
  assert.equal((await repo.load())[0].status, 'completed')
  assert.equal((await repo.load())[0].providerSessionId, 'native-session')
  await fs.writeFile(join(root, 'sessions.json'), '{broken')
  await assert.rejects(repo.load(), /保留原文件/)
})

test('service binds cwd, streams and persists native session identity, gates approvals and reconciles files', async t => {
  const root = await fixture(t), work = join(root, 'work')
  await fs.mkdir(work)
  let nativeResume: string | undefined
  let accepted = false
  const run = async (_executable: string, session: AgentSession, _prompt: string, sink: AgentSink) => {
    nativeResume = session.providerSessionId
    sink.sessionId('native-thread')
    sink.message('answer', '正在', true); sink.message('answer', '写脚本', true)
    accepted = (await sink.request({ kind: 'approval', title: 'A command', detail: 'test command' })).approved
    if (accepted) await fs.writeFile(join(work, 'script.md'), '# 宣传脚本')
    sink.message('answer', '文件已写入')
  }
  const service = new AgentService({ directory: join(root, 'store'), currentRoot: () => work, emit: () => {}, detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }], runners: { codex: run, claude: run } })
  await service.initialize(); t.after(() => service.dispose())
  await assert.rejects(service.create('codex', root), /工作目录/)
  const session = await service.create('codex', work)
  await service.send({ sessionId: session.id, text: '写脚本', references: [] })
  await assert.rejects(service.send({ sessionId: session.id, text: 'duplicate', references: [] }), /尚未结束/)
  await eventually(() => session.status === 'waiting')
  assert.equal(accepted, false)
  service.answer(session.id, session.requests[0].id, { approved: true })
  await eventually(() => session.status === 'completed')
  assert.equal(accepted, true); assert.equal(nativeResume, undefined)
  assert.equal(session.cwd, work); assert.equal(session.changes[0].name, 'script.md')
  assert.deepEqual(session.messages.filter(m => m.role === 'assistant').map(m => m.text), ['文件已写入'])
  await service.send({ sessionId: session.id, text: '继续修改', references: [] })
  await eventually(() => session.status === 'waiting')
  assert.equal(nativeResume, 'native-thread')
  service.stop(session.id)
  await eventually(() => session.status === 'stopped')
  await assert.rejects(async () => service.answer(session.id, 'expired', { approved: true }), /已结束/)
  assert.equal(session.requests.length, 0)
})

test('service refuses cross-workspace references and overlapping writers before invoking the CLI', async t => {
  const root = await fixture(t), work = join(root, 'work')
  await fs.mkdir(work); await fs.writeFile(join(root, 'private.md'), 'private')
  let called = 0
  const run = async (_path: string, _session: AgentSession, _prompt: string, sink: AgentSink) => { called++; await sink.request({ kind: 'approval', title: 'wait', detail: '' }) }
  const service = new AgentService({ directory: join(root, 'store'), currentRoot: () => work, emit: () => {}, detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }], runners: { codex: run, claude: run } })
  await service.initialize(); t.after(() => service.dispose())
  const first = await service.create('codex', work), second = await service.create('codex', work)
  await service.send({ sessionId: first.id, text: 'read', references: [{ name: 'private.md', path: join(root, 'private.md'), kind: 'file' }] })
  await eventually(() => first.status === 'failed'); assert.equal(called, 0)
  await service.send({ sessionId: first.id, text: 'task', references: [] })
  await assert.rejects(service.send({ sessionId: second.id, text: 'task', references: [] }), /还有任务/)
  await eventually(() => first.status === 'waiting')
  service.stop(first.id)
  await eventually(() => !agentBusy(first.status))
})
