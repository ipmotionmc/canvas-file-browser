import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, writeFile, readFile, rm, mkdir, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentService } from '../src/main/agents/service.ts'
import { RecordingService } from '../src/main/recording/service.ts'
import { createRecordingController } from '../src/renderer/src/recording/controller.ts'
import { parseReplay, ReplayTimeline } from '../src/core/operations.ts'
import type { AgentSink, AgentSession } from '../src/core/agent.ts'
import type { CanvasScene, RecordingStatus } from '../src/core/canvasScene.ts'

test('session subscribers are independent and replay reconstructs changes without calling the agent', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'replay-agent-')))
  const root = join(dir, 'project'),
    out = join(dir, 'captures')
  await mkdir(root)
  const recorder = new RecordingService(out)
  let runs = 0
  const run = async (_binary: string, _session: AgentSession, _prompt: string, sink: AgentSink) => {
    runs++
    sink.message('answer', '已经')
    sink.tool('write', '写入文件', '灵感.md', 'running')
    await writeFile(join(root, '灵感.md'), '海上的日出')
    sink.tool('write', '写入文件', '已写入', 'completed')
    sink.message('answer', '保存', true)
  }
  const done = Promise.withResolvers<void>()
  const service = new AgentService({
    directory: dir,
    currentRoot: () => root,
    emit: (event) => {
      if (event.session.status === 'completed') done.resolve()
    },
    detect: async () => [{ provider: 'codex', available: true, executable: 'test' }],
    runners: { codex: run, claude: run },
  })
  t.after(async () => {
    await service.dispose()
    await recorder.flush()
    await rm(dir, { recursive: true, force: true })
  })
  await service.initialize()
  const session = await service.create('codex', root)
  let events = 0
  const unsubscribe = service.subscribe(() => {
    events++
  })
  service.subscribe((s) => recorder.observeSession(s))
  await recorder.start(root, session.id)
  await service.create('codex', root)
  assert.equal(events, 1)
  unsubscribe()
  await service.send({ sessionId: session.id, text: '写下灵感', references: [] })
  await done.promise
  await Promise.all([recorder.flush(), recorder.flush()])
  assert.equal((await readdir(out)).length, 1)
  assert.equal(events, 1)
  const bundle = parseReplay(JSON.parse(await readFile(recorder.status().path!, 'utf8')))
  const replay = new ReplayTimeline(bundle)
  const final = replay.atSource(bundle.sourceDuration)
  assert.equal(recorder.status().messages, 2)
  assert.deepEqual(Object.keys(final.sessions), [session.id])
  assert.deepEqual(
    final.messages.map((m) => m.text),
    ['写下灵感', '已经保存']
  )
  assert.equal(final.tools[0].status, 'completed')
  assert.ok(Object.values(final.nodes).some((node) => node.name === '灵感.md'))
  assert.equal(replay.atSequence(0).messages.length, 0)
  assert.equal(runs, 1)
})

test('capture controller fences commands, samples only the recorded root and survives a lost final frame', async () => {
  let status: RecordingStatus = { active: false, operations: 0, messages: 0, warnings: [] }
  let path = '/work',
    starts = 0,
    stops = 0,
    fail = false
  const frames: string[] = [],
    notices: string[] = []
  const ctl = createRecordingController(
    {
      status: async () => status,
      start: async (root, sessionId) => {
        starts++
        return (status = { ...status, active: true, root, sessionId })
      },
      resume: async () => null,
      scene: async (scene, viewer) => {
        if (fail) throw Error('gone')
        frames.push(scene.root.path + ':' + viewer)
      },
      stop: async () => {
        stops++
        status = { ...status, active: false, path: '/saved' }
        return { status, path: '/saved' }
      },
      export: async () => null,
    },
    {
      target: async () => ({ path, sessionId: 'A' }),
      frame: () => ({ scene: { root: { path } } as CanvasScene, viewer: 'draft.md' }),
      notify: (message) => notices.push(message),
    }
  )
  const disconnect = ctl.connect()
  try {
    await Promise.all([ctl.run('toggle'), ctl.run('toggle')])
    assert.equal(starts, 1)
    assert.deepEqual(frames, ['/work:draft.md'])
    path = '/elsewhere'
    await ctl.run('toggle')
    assert.equal(stops, 1)
    assert.ok(notices.some((n) => n.includes('未录到对话消息')))
    assert.equal(frames.length, 1)
    await ctl.run('toggle')
    fail = true
    await ctl.run('toggle')
    assert.equal(stops, 2)
    assert.ok(notices.some((n) => n.includes('最后一帧')))
    assert.equal(ctl.store.getState().status.path, '/saved')
  } finally {
    disconnect()
  }
})
