import test from 'node:test'
import assert from 'node:assert/strict'
import type { AgentMessage, AgentSession, AgentFileChange } from '../src/core/agent.ts'
import type { MediaState } from '../src/core/media.ts'
import { timeline, sidebarSession, orderedChanges, mediaPath, runningStepShown } from '../src/renderer/src/agent/timeline.ts'

const cwd = '/project'
const tool = (id: string, extra: Partial<AgentMessage> = {}): AgentMessage => ({
  id,
  at: 1,
  title: '运行命令',
  text: 'ok',
  role: 'tool',
  state: 'completed',
  ...extra,
})
const user = tool('user', { role: 'user' })
const answer = tool('answer', { role: 'assistant' })
const job = (id: string, state: MediaState, updatedAt = 1) =>
  tool('media-job:' + id, {
    text: JSON.stringify({
      jobId: id,
      state,
      outputPath: 'shots/' + id + '.mp4',
      kind: 'video',
      phase: '渲染',
      references: [],
      createdAt: 1,
      updatedAt,
    }),
  })
function change(path: string, kind: AgentFileChange['kind'] = 'added'): AgentFileChange {
  return { path: cwd + '/' + path, name: path.split('/').at(-1)!, kind }
}
function session(messages: AgentMessage[]): AgentSession {
  return {
    id: 's',
    createdAt: 1,
    updatedAt: 2,
    title: '作品',
    provider: 'codex',
    cwd,
    status: 'completed',
    messages,
    activity: '任务已完成',
    changes: [],
    requests: [],
  }
}

test('adjacent tools collapse without swallowing failures or crossing browser, assembly or user messages', () => {
  const records = [
    user,
    tool('a'),
    tool('b', { state: 'failed' }),
    tool('browser', { browserStep: { kind: 'comments' } }),
    tool('c'),
    answer,
    tool('cut', { assemblyStep: {} }),
    tool('d'),
  ]
  const result = timeline(records, cwd)
  assert.deepEqual(
    result.rows.map((r) => r.kind),
    ['message', 'tools', 'workspace', 'tools', 'message', 'workspace', 'tools']
  )
  const group = result.rows[1]
  assert.ok(group.kind === 'tools')
  assert.deepEqual(group.tools, records.slice(1, 3))
  assert.equal(group.tools[1].state, 'failed')
})

test('polls and old copies cannot duplicate jobs, replace a later result or turn ordinary JSON into a preview', () => {
  const rows = timeline(
    [
      job('01', 'succeeded', 5),
      tool('poll', { title: 'media_job_status' }),
      job('02', 'running'),
      job('01', 'running', 2),
      tool('shell', { text: job('03', 'running').text }),
    ],
    cwd
  )
  assert.equal(rows.rows.length, 2)
  const group = rows.rows[0]
  assert.ok(group.kind === 'media')
  assert.deepEqual(
    group.jobs.map((j) => j.state),
    ['succeeded', 'running']
  )
  assert.deepEqual(
    rows.active.map((j) => j.jobId),
    ['02']
  )
  assert.equal(rows.rows[1].kind, 'tools')
})

test('background media updates display status without changing the actual session or hiding approvals', () => {
  const s = session([user, job('01', 'running'), answer])
  assert.equal(sidebarSession(s).status, 'running')
  assert.match(sidebarSession(s).activity, /1 项素材生成中/)
  assert.equal(s.status, 'completed')
  assert.equal(sidebarSession({ ...s, status: 'waiting' }).status, 'waiting')
  const interrupted = session([user, job('01', 'interrupted'), answer])
  assert.equal(sidebarSession(interrupted).status, 'failed')
  const later = session([...interrupted.messages, tool('new', { role: 'user' }), answer])
  assert.equal(sidebarSession(later).status, 'completed')
  assert.equal(sidebarSession(session([user, job('01', 'succeeded')])).status, 'completed')
})

test('confirmed cuts outrank project videos, tables and seeds while keeping the diff intact', () => {
  const changes = ['04.seed.json', 'shots/01.mp4', '剪辑.csv', 'demo.mp4', 'edits/成片.mp4'].map((p) => change(p))
  changes.push(change('old.mp4', 'deleted'))
  const cut = tool('cut', { assemblyStep: { file: { kind: 'file', name: '成片.mp4', path: changes[4].path } } })
  const sorted = orderedChanges({ messages: [user, cut], cwd, changes })
  assert.deepEqual(
    sorted.map((f) => f.name),
    ['成片.mp4', 'demo.mp4', '剪辑.csv', '01.mp4', '04.seed.json', 'old.mp4']
  )
  assert.equal(changes[0].name, '04.seed.json')
  assert.equal(orderedChanges({ messages: [cut, user], cwd, changes })[0].name, 'demo.mp4')
})

test('only exact current-turn file paths become clickable, including nested names', () => {
  const changes = [
    change('shots/01.mp4'),
    change('deleted.csv', 'deleted'),
    change('../escape.csv'),
    change('分镜.csv'),
  ]
  const { rows } = timeline([answer, user, tool('reply', { role: 'assistant' })], cwd, changes)
  const [past, request, reply] = rows
  assert.ok(past.kind === 'message' && request.kind === 'message' && reply.kind === 'message')
  assert.equal(past.files, undefined)
  assert.equal(request.files, undefined)
  assert.equal(reply.files?.get('shots/01.mp4'), '/project/shots/01.mp4')
  assert.equal(reply.files?.get('分镜.csv'), '/project/分镜.csv')
  for (const path of ['01.mp4', 'deleted.csv', '../escape.csv', 'https://example.org'])
    assert.ok(!reply.files?.has(path))
  assert.equal(mediaPath('C:\\work', 'shots/01.mp4'), 'C:\\work\\shots\\01.mp4')
  for (const path of ['/a.mp4', 'a/../../b', 'C:\\work', 'http://example.org', ''])
    assert.equal(mediaPath(cwd, path), undefined)
})

test('sequence remains visible through final assembly without duplicating tool polls', () => {
  const step = tool('sequence:x', {
    assemblyStep: { sequenceId: 'x' },
    state: 'running',
    text: '2 / 2 镜 · 正在合成成片',
  })
  const s = session([
    user,
    tool('start', { title: 'media_sequence' }),
    step,
    tool('poll', { title: 'mcp__canvas_media__media_sequence_status' }),
    answer,
  ])
  assert.deepEqual(
    timeline(s.messages, cwd).rows.map((r) => r.id),
    ['user', step.id, 'answer']
  )
  assert.equal(sidebarSession(s).status, 'running')
  assert.equal(sidebarSession(s).activity, step.text)
  assert.equal(sidebarSession(session([user, { ...step, state: 'completed' }])).status, 'completed')
})

test('sequence card groups only its own jobs regardless of restore order and uses the freshest receipt', () => {
  const board = {
    shots: [{ name: '01.mp4', durationSeconds: 5, video: { state: 'running' as const, jobId: '01' } }],
  }
  const step = tool('sequence:x', { assemblyStep: { sequenceId: 'x', board }, state: 'running', text: '正在合成' })
  const messages = [user, job('01', 'running', 1), step, job('02', 'succeeded'), job('01', 'succeeded', 2), answer]
  const feed = timeline(messages, cwd)
  assert.deepEqual(
    feed.rows.map((r) => r.id),
    ['user', 'sequence:x', 'media-job:02', 'answer']
  )
  assert.equal(feed.jobs.get('01')?.state, 'succeeded')
  assert.equal(feed.inlineProgress, true)
  const failed = { ...step, state: 'failed' as const, text: '合成未完成' }
  assert.equal(sidebarSession(session([user, failed])).status, 'failed')
  assert.equal(sidebarSession(session([user, failed, user, answer])).status, 'completed')
  assert.equal(
    sidebarSession(session([user, { ...failed, assemblyStep: { ...step.assemblyStep, stopped: true } }])).status,
    'completed'
  )
})

test('full diff retains all assets, grouped seed and output paths are available for a compact overview', () => {
  const video = job('01', 'succeeded')
  video.text = JSON.stringify({ ...JSON.parse(video.text), seedPath: 'shots/01.seed.json' })
  const board = {
    shots: [{ name: '01.mp4', durationSeconds: 5, video: { jobId: '01', state: 'succeeded' as const } }],
  }
  const step = tool('sequence:x', {
    assemblyStep: { board, sequenceId: 'x', file: { kind: 'file', name: 'film.mp4', path: cwd + '/film.mp4' } },
  })
  const changes = ['shots/01.mp4', 'shots/01.seed.json', 'film.mp4', '分镜.csv'].map((p) => change(p))
  const feed = timeline([user, step, video], cwd, changes)
  assert.deepEqual(
    [...feed.sequencePaths].sort(),
    changes
      .slice(0, 3)
      .map((f) => f.path)
      .sort()
  )
  assert.equal(changes.length, 4)
  assert.equal(timeline([user, step, video, user], cwd, changes).sequencePaths.size, 0)
})

test('selecting a shot matches the exact output, its seed slot and film across turns, never just a basename', async () => {
  const { selectedShot, shotPaths, material } = await import('../src/renderer/src/agent/sequenceLinks.ts')
  const make = (id: string, kind: 'image' | 'video', outputPath: string, state = 'succeeded') =>
    tool('media-job:' + id, {
      text: JSON.stringify({
        jobId: id,
        kind,
        outputPath,
        seedPath: outputPath.replace(/\.[^.]+$/, '.seed.json'),
        state,
        phase: '生成',
        references: [],
        createdAt: 1,
        updatedAt: 1,
      }),
    })
  const shot = {
    name: '01.mp4',
    durationSeconds: 5,
    image: { jobId: 'frame', state: 'succeeded' as const },
    video: { jobId: 'clip', state: 'running' as const },
  }
  const card = tool('sequence:s', {
    assemblyStep: {
      sequenceId: 's',
      board: { shots: [shot] },
      file: { name: '成片.mp4', path: '/project/成片.mp4', kind: 'file' },
    },
  })
  const records = [
    user,
    card,
    make('frame', 'image', 'images/01.jpg'),
    make('clip', 'video', 'shots/01.mp4', 'running'),
  ]
  const feed = timeline([...records, user, answer], cwd)
  const step = feed.rows.find((row) => row.kind === 'workspace')
  assert.ok(step?.kind === 'workspace')
  assert.deepEqual(step.assets?.map(({ job, paths }) => [job.jobId, paths[0]]), [
    ['frame', '/project/images/01.jpg'],
    ['clip', '/project/shots/01.seed.json'],
  ])
  const frame = material(shot.image, feed.jobs, cwd, 'image')
  const video = material(shot.video, feed.jobs, cwd, 'video')
  assert.deepEqual(shotPaths(video, frame), [
    '/project/shots/01.seed.json',
    '/project/images/01.jpg',
    '/project/images/01.seed.json',
  ])
  const entry = {
    id: 'x',
    kind: 'file' as const,
    path: '/project/images/01.jpg',
    name: '01.jpg',
    mtime: 0,
    size: 1,
  }
  assert.equal(selectedShot(feed.shotLinks, entry)?.kind, 'image')
  assert.equal(selectedShot(feed.shotLinks, { ...entry, path: '/project/new/01.jpg' }), undefined)
  assert.equal(selectedShot(feed.shotLinks, { ...entry, path: '/project/shots/01.mp4' }), undefined)
  const slot = { id: 's', path: '/project/shots/01.seed.json', name: '01.seed.json' }
  assert.deepEqual(selectedShot(feed.shotLinks, { ...entry, path: '/project/shots/01.mp4', seedSlot: slot }), {
    messageId: card.id,
    index: 0,
    kind: 'video',
  })
  assert.equal(selectedShot(feed.shotLinks, { ...entry, path: '/project/成片.mp4' })?.kind, 'film')
  assert.equal(selectedShot(feed.shotLinks, null), undefined)
  assert.equal(feed.sequencePaths.size, 0)
  const finished = timeline([...records, make('clip', 'video', 'shots/01.mp4')], cwd)
  assert.equal(shotPaths(material(shot.video, finished.jobs, cwd, 'video'), frame)[0], '/project/shots/01.mp4')
})

test('show production after queue acknowledgement in its own turn and link only confirmed background outputs', () => {
  const board = { shots: [{ name: 'planned.mp4', durationSeconds: 5, video: { jobId: '01', state: 'succeeded' as const } }] }
  const step = tool('sequence:late', {
    assemblyStep: { board, sequenceId: 'late', file: { kind: 'file', name: 'film.mp4', path: cwd + '/film.mp4' } },
  })
  const messages = [user, step, answer, job('01', 'succeeded')]
  const feed = timeline(messages, cwd)
  assert.deepEqual(feed.displayRows.map(row => row.id), ['user', 'answer', step.id])
  assert.deepEqual(feed.rows.map(row => row.id), ['user', step.id, 'answer'])
  const reply = feed.displayRows[1]
  assert.ok(reply.kind === 'message')
  assert.equal(reply.files?.get('film.mp4'), cwd + '/film.mp4')
  assert.equal(reply.files?.get('shots/01.mp4'), cwd + '/shots/01.mp4')
  assert.equal(reply.files?.get('planned.mp4'), undefined)
  const removed = timeline(messages, cwd, [change('film.mp4', 'deleted')]).displayRows[1]
  assert.ok(removed.kind === 'message' && !removed.files?.has('film.mp4'))
  const next = timeline([...messages, tool('next', { role: 'user' }), answer], cwd)
  assert.deepEqual(next.displayRows.map(row => row.id), ['user', 'answer', step.id, 'next', 'answer'])
  assert.ok(next.displayRows.every(row => row.kind !== 'message' || !row.files))
})

test('a finished board stays above replies and commands that came after it', () => {
  const board = { shots: [{ name: 'a.mp4', durationSeconds: 5, video: { jobId: '01', state: 'succeeded' as const } }] }
  const step = (state: AgentMessage['state']) => tool('sequence:done', { at: 2, state, assemblyStep: { board, sequenceId: 'done' } })
  const ack = tool('ack', { role: 'assistant', at: 3 })
  const later = tool('later', { role: 'assistant', at: 10 })
  const command = tool('command', { at: 11, state: 'running' })
  const rows = (state: AgentMessage['state']) =>
    timeline([tool('user', { role: 'user', at: 1 }), step(state), ack, job('01', 'succeeded', 5), later, command], cwd).displayRows.map(row => row.id)
  assert.deepEqual(rows('completed'), ['user', 'ack', 'sequence:done', 'later', 'command'])
  // While it runs, the live board stays at the bottom of the turn.
  assert.deepEqual(rows('running'), ['user', 'ack', 'later', 'command', 'sequence:done'])
  // A board that failed before any job started ends where it was planned.
  const failed = timeline([tool('user', { role: 'user', at: 1 }), tool('sequence:none', { at: 2, state: 'failed',
    assemblyStep: { sequenceId: 'none', board: { shots: [{ name: 'b.mp4', durationSeconds: 5, video: { state: 'waiting' } }] } } }), later], cwd)
  assert.deepEqual(failed.displayRows.map(row => row.id), ['user', 'sequence:none', 'later'])
})

test('the status line leaves a running step to its own row', () => {
  const running = { status: 'running' as const, messages: [user, tool('cmd', { state: 'running' })] }
  assert.equal(runningStepShown(running), true)
  // Thinking or a plan step says something the steps don't.
  assert.equal(runningStepShown({ ...running, activityKind: 'thinking' }), false)
  // Between steps the line still says what the agent is doing.
  assert.equal(runningStepShown({ status: 'running', messages: [user, tool('cmd')] }), false)
  assert.equal(runningStepShown({ ...running, status: 'waiting' }), false)
})
