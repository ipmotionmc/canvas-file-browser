import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { SteerClosedError, type AgentSession, type AgentSink } from '../src/core/agent.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { ClaudeInbox } from '../src/main/agents/claudeInbox.ts'

async function until(fn: () => boolean) {
  for (let i = 0; i < 400; i++) { if (fn()) return; await wait(10) }
  assert.fail('Timed out')
}

async function setup(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-follow-')))
  const work = join(root, 'work')
  await fs.mkdir(work)
  let current: string | null = work
  const received: string[] = []
  const turns: string[] = []
  let finish!: (fail?: boolean) => void
  let sink!: AgentSink
  const runner = async (_: string, session: AgentSession, prompt: string, output: AgentSink, signal: AbortSignal) => {
    sink = output
    output.sessionId("native-thread")
    turns.push(prompt)
    output.onSteer!(async text => {
      if (text === 'reject') throw Error('missed turn')
      if (text.includes('raced')) throw new SteerClosedError('当前任务已结束')
      received.push(text)
    })
    await new Promise<void>((resolve, reject) => {
      finish = fail => fail ? reject(Error('failed')) : resolve()
      signal.addEventListener('abort', () => resolve(), { once: true })
    })
    output.message('answer', 'done')
  }
  const start = async () => {
    const service = new AgentService({
      currentRoot: () => current, directory: join(root, 'app'), emit: () => {},
      detect: async () => [{ provider: 'codex', executable: 'fake', available: true }],
      runners: { codex: runner, claude: runner },
    })
    await service.initialize()
    return service
  }
  const service = await start()
  t.after(async () => { await service.dispose(); await fs.rm(root, { recursive: true, force: true }) })
  const session = await service.create('codex', work)
  const sessionId = session.id
  const input = (text: string) => ({ sessionId, text, references: [] })
  await service.send(input('first'))
  await until(() => !!session.canSteer)
  const follow = (action: 'steer' | 'queue', text: string) => service.followUp({ action, runId: session.runId!, input: input(text) })
  return { root, work, service, session, sessionId, received, turns, follow, input, start,
    finish: (fail?: boolean) => finish(fail), sink: () => sink, switchProject: () => { current = null } }
}

test('steering uses the same runner and does not answer approval requests or forge a new changeset', async t => {
  const { service, session, sessionId, work, root, input, sink, turns, follow, finish, received } = await setup(t)
  const approval = sink().request({ kind: 'approval', title: 'confirm', detail: '' })
  const runId = session.runId!
  await assert.rejects(service.followUp({ action: 'steer', input: input('old'), runId: 'stale' }), /任务已结束/)
  await assert.rejects(service.followUp({ action: 'steer', runId, input: { ...input('escape'),
    references: [{ path: root, kind: 'dir', name: 'outside' }] } }), /工作目录/)
  await assert.rejects(follow('steer', 'reject'), /missed turn/)
  await fs.writeFile(join(work, 'scene.md'), 'shot')
  await service.followUp({ action: 'steer', runId, input: { ...input('second'),
    references: [{ path: 'scene.md', name: 'bad', kind: 'file' }], skill: { title:'test', instructions:'story' } } })
  assert.match(received[0], /second.*story.*scene.md/s)
  assert.equal(session.messages.at(-1)?.steering, true)
  assert.equal(session.messages.length, 2)
  assert.equal(turns.length, 1)
  assert.equal(session.status, 'waiting')
  service.answer(sessionId, session.requests[0].id, { approved: false })
  assert.equal((await approval).approved, false)
  finish()
  await until(() => !service.hasActiveRuns)
  const dir = join(work, '.canvas', 'changesets')
  const files = await fs.readdir(dir)
  assert.equal(files.length, 1)
  assert.equal(JSON.parse(await fs.readFile(join(dir, files[0]), 'utf8')).turn, session.messages[0].id)
  await assert.rejects(service.followUp({ action: 'steer', runId, input: input('late') }), /已结束/)
})

test('queue advances in order after success, without carrying turn permissions or duplicating promoted prompts', async t => {
  const { service, session, sessionId, follow, received, finish, turns } = await setup(t)
  service.setApprovalMode(sessionId, 'turn')
  for (const item of ['one', 'promote', 'discard', 'two']) await follow('queue', item)
  const [,promote,discard] = session.queue!
  await service.followUp({ action:'remove', id:discard.id, sessionId })
  await service.followUp({ action:'now', id:promote.id, sessionId, runId:session.runId })
  assert.deepEqual(received, ['promote'])
  finish()
  await until(() => turns.length === 2)
  assert.equal(service.snapshot().approvalModes[sessionId], undefined)
  finish()
  await until(() => turns.length === 3)
  finish()
  await until(() => !service.hasActiveRuns)
  assert.deepEqual(turns, ['first', 'one', 'two'])
  assert.deepEqual(session.messages.filter(m => m.role === 'user').map(m => m.text), ['first','promote','one','two'])
  assert.equal(session.queue?.length, 0)
})

for (const mode of ['stop', 'failure', 'project switch']) test('pending instructions stay private and paused after ' + mode, async t => {
  const { service, session, sessionId, follow, turns, finish, switchProject, start, work } = await setup(t)
  await follow('queue', 'unsent-private')
  if (mode === 'project switch') switchProject()
  if (mode === 'stop') service.stop(sessionId)
  else finish(mode === 'failure')
  await until(() => !service.hasActiveRuns)
  assert.equal(session.queue?.[0].automatic, undefined)
  assert.equal(turns.length, 1)
  const raw = await fs.readFile(join(work,'.canvas','sessions', sessionId+'.json'), 'utf8')
  assert.ok(!raw.includes('unsent-private'))
  if (mode === 'project switch') return
  const restored = await start()
  try {
    const saved = restored.snapshot().sessions[0]
    assert.equal(saved.queue?.[0].text, 'unsent-private')
    assert.equal(saved.queue?.[0].automatic, undefined)
    assert.equal(restored.hasActiveRuns, false)
    await restored.followUp({action:'now', id:saved.queue![0].id, sessionId})
    await until(() => turns.length === 2)
    finish()
    await until(() => !restored.hasActiveRuns)
    assert.equal(saved.queue?.length, 0)
  } finally { await restored.dispose() }
})

test('Claude streaming input waits for follow-ups and drains accepted messages before closing', async () => {
  const inbox = new ClaudeInbox()
  const iterator = inbox.messages()
  await inbox.push('', 'first', [], 'a')
  assert.equal((await iterator.next()).value?.uuid, 'a')
  const more = iterator.next()
  await inbox.push('session', 'second', [], 'b')
  await inbox.push('session', 'last', [], 'c')
  inbox.close()
  assert.equal((await more).value?.uuid, 'b')
  assert.equal((await iterator.next()).value?.uuid, 'c')
  assert.ok((await iterator.next()).done)
  await assert.rejects(inbox.push('session','late',[],'d'), /已结束/)
})

test('an unacknowledged promotion is paused, never resubmitted by the next turn', async t => {
  const { service, session, sessionId, follow, finish, turns } = await setup(t)
  await follow('queue', 'reject')
  const id = session.queue![0].id
  await assert.rejects(service.followUp({ action:'now', sessionId, id, runId:session.runId }), /missed turn/)
  finish()
  await until(() => !service.hasActiveRuns)
  assert.equal(session.queue![0].automatic, undefined)
  assert.deepEqual(turns, ['first'])
})

test('a message sent after the turn ended but while the run goes on waits for the next turn', async t => {
  const { session, sink, follow, finish, received, turns } = await setup(t)
  // Claude closes its turn while a background command keeps the run alive.
  sink().onSteer!()
  assert.equal(session.canSteer, undefined)
  await follow('steer', 'after the turn')
  // A message that raced the turn's end is queued as well, not refused.
  sink().onSteer!(async text => { if (text.includes('raced')) throw new SteerClosedError('当前任务已结束'); received.push(text) })
  await follow('steer', 'raced')
  assert.deepEqual(received, [])
  assert.deepEqual(session.queue?.map(item => [item.text, item.automatic]), [['after the turn', true], ['raced', true]])
  assert.ok(!session.messages.some(message => message.steering))
  finish()
  await until(() => turns.length === 2)
  assert.match(turns[1], /after the turn/)
})
