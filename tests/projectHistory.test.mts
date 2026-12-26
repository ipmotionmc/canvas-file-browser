import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, realpath, mkdir, writeFile, rm, symlink, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ReplayTimeline, parseReplay, type ReplayBundle } from '../src/core/operations.ts'
import { ReplayJournal } from '../src/main/recording/journal.ts'
import { ProjectHistoryService } from '../src/main/recording/history.ts'
import { MediaService } from '../src/main/media/service.ts'
import { fileArrivals, openingSequence } from '../website/src/player/arrivals.ts'
import type { AgentSession } from '../src/core/agent.ts'

async function setup(t: import('node:test').TestContext, limit = 40) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'project-replay-')))
  const root = join(base, 'project'),
    other = join(base, 'other'),
    dir = join(base, 'private')
  await mkdir(root)
  await mkdir(other)
  let history = new ProjectHistoryService(new ReplayJournal(dir, limit))
  t.after(async () => {
    await history.close()
    await rm(base, { recursive: true, force: true })
  })
  return {
    root,
    other,
    dir,
    history,
    async restart() {
      await history.close()
      history = new ProjectHistoryService(new ReplayJournal(dir, limit))
      return history
    },
  }
}
const end = (b: ReplayBundle) => new ReplayTimeline(b).atSequence(b.operations.length)
test('back-to-back tool updates survive automatic session batching and a restart', async (t) => {
  const { root, history, restart } = await setup(t)
  const session: AgentSession = {
    projectRoot: root,
    cwd: root,
    id: 's',
    title: 'check',
    provider: 'codex',
    status: 'running',
    activity: '准备',
    createdAt: 0,
    updatedAt: 0,
    requests: [],
    changes: [],
    messages: [{ role: 'user', id: 'u', text: '检查文件', at: 1 }],
  }
  history.session(session)
  session.activity = '正在运行命令'
  session.messages.push({
    role: 'tool',
    id: 'cmd',
    title: '运行命令',
    text: 'input',
    state: 'running',
    at: 2,
  })
  history.session(session)
  session.activity = '正在处理结果'
  Object.assign(session.messages.at(-1)!, { state: 'completed', text: 'output' })
  history.session(session)
  const next = await restart()
  const bundle = await next.load(root, (await next.list(root)).items[0].id)
  const timeline = new ReplayTimeline(bundle)
  const states = bundle.operations
    .filter((op) => op.type === 'tool.updated')
    .map((op) => {
      const state = timeline.atSequence(op.sequence)
      return [state.tools[0].status, state.tools[0].detail, state.sessions.s.activity]
    })
  assert.deepEqual(states, [
    ['running', 'input', '正在运行命令'],
    ['completed', 'output', '正在处理结果'],
  ])
})

test('automatic history survives a restart and isolates work by project without a recording command', async (t) => {
  const { root, other, history, restart } = await setup(t)
  const doc = join(root, '分镜.csv'),
    ref = join(root, '参考.jpg')
  await writeFile(ref, 'data')
  await writeFile(join(root, 'unrelated.md'), 'not part of this session')
  const session: AgentSession = {
    projectRoot: root,
    cwd: root,
    id: 'session',
    provider: 'codex',
    status: 'starting',
    activity: '准备',
    title: '手记',
    createdAt: 0,
    updatedAt: 0,
    changes: [],
    requests: [],
    messages: [
      { id: 'old', role: 'assistant', text: 'previous turn', at: 0 },
      {
        id: 'user1',
        role: 'user',
        text: '制作分镜',
        at: 2,
        references: [{ name: '参考.jpg', path: ref, kind: 'file' }],
      },
    ],
  }
  history.session(session)
  await history.flush(root)
  await writeFile(doc, '镜号\n1')
  session.messages.push({ id: 'reply', role: 'assistant', text: '正在', at: 3 })
  session.status = 'running'
  history.session(session)
  history.changed({ root, paths: [root], members: [{ path: root, names: ['分镜.csv'] }] })
  await history.flush(root)
  await writeFile(doc, '镜号\n2')
  session.messages.at(-1)!.text += '制作'
  session.status = 'completed'
  session.changes = [{ path: doc, name: '分镜.csv', kind: 'modified' }]
  history.session(session)
  const reopened = await restart(),
    item = (await reopened.list(root)).items[0]
  assert.equal(item.messages, 2)
  assert.equal((await reopened.list(other)).items.length, 0)
  await assert.rejects(() => reopened.load(other, item.id))
  const bundle = await reopened.load(root, item.id),
    state = end(bundle)
  assert.deepEqual(
    state.messages.map((m) => m.text),
    ['制作分镜', '正在制作']
  )
  assert.equal(state.messages[0].references.length, 1)
  assert.equal(state.sessions.session.status, 'completed')
  assert.ok(bundle.operations.some((o) => o.type === 'message.text.appended'))
  assert.equal(Object.values(state.nodes).find((n) => n.name === '分镜.csv')?.versionIds.length, 2)
  assert.ok(Object.values(bundle.initial.nodes).some((n) => n.name === 'unrelated.md'))
  assert.ok(!Object.values(bundle.initial.nodes).some((n) => n.name === '分镜.csv'))
  await reopened.configure(root, false)
  reopened.session({ ...session, status: 'running', messages: [session.messages[1]] })
  reopened.edit(root, [doc])
  assert.equal((await reopened.list(root)).items.length, 1)
  assert.equal((await reopened.clear(root)).bytes, 0)
  assert.equal((await reopened.list(root)).enabled, false)
})

test('bounded project storage shares content, skips secrets and symlink targets, and retires old episodes', async (t) => {
  const { root, other, history } = await setup(t, 2)
  const file = join(root, 'notes.md')
  await writeFile(file, 'x'.repeat(32000))
  await writeFile(join(other, 'hidden.md'), 'outside project')
  await symlink(other, join(root, 'link'))
  await writeFile(join(root, 'credentials.json'), 'sensitive')
  for (let i = 0; i < 3; i++) {
    history.edit(root, [file, join(root, 'credentials.json'), join(root, 'link/hidden.md')])
    await history.flush(root, true)
  }
  const list = await history.list(root)
  assert.equal(list.items.length, 2)
  assert.ok(list.bytes < 39000)
  const b = await history.load(root, list.items[0].id)
  assert.equal(Object.keys(b.resources).length, 1)
  assert.doesNotMatch(JSON.stringify(b), /credentials|outside project|sensitive/)
})

test('media lifecycle stores verified outputs, recipes and references, never provider handles or executable jobs', async (t) => {
  const { root, dir, history, restart } = await setup(t)
  let submissions = 0
  const service = new MediaService(
    join(dir, 'media'),
    {
      capabilities: () => ({ image: true, video: true, references: true }),
      image: async () => {
        submissions++
        return { data: Buffer.from('picture'), mime: 'image/png' }
      },
      video: async () => {
        submissions++
        return 'private-task-id'
      },
      poll: async () => ({ state: 'succeeded', url: 'https://media.example/signed-url' }),
      download: async () => Buffer.from('rendered-video'),
    },
    { pollMs: 1 }
  )
  await service.initialize()
  service.onObservation = (cwd, _session, event) => history.generation(root, cwd, event)
  const bridge = service.bridge({ cwd: root, sessionId: 'unlinked', turnId: 'one' })
  await bridge.call('media_generate_image', {
    requestId: 'one',
    prompt: '画一座灯塔',
    outputPath: 'frame.png',
  })
  await service.settle()
  await bridge.call('media_generate_video', {
    requestId: 'two',
    prompt: '让灯塔亮起来',
    references: ['frame.png'],
    outputPath: 'film.mp4',
    mode: 'reference',
    durationSeconds: 5,
  })
  await service.settle()
  const reopened = await restart()
  const record = (await reopened.list(root)).items[0]
  assert.equal(record.generations, 2)
  const bundle = await reopened.load(root, record.id)
  assert.doesNotMatch(JSON.stringify(bundle), /private-task-id|signed-url|providerId|requestId|\.seed\.json/)
  const state = end(bundle),
    jobs = Object.values(state.generations!)
  assert.equal(jobs[0].recipe?.prompt, '画一座灯塔')
  assert.equal(jobs[1].recipe?.seconds, 5)
  assert.equal(jobs[1].recipe?.references[0].path, 'frame.png')
  assert.equal(jobs[1].recipe?.references[0].hash, jobs[0].outputHash)
  assert.ok(jobs.every((j) => j.state === 'succeeded' && j.outputHash && bundle.resources[j.outputHash]))
  const first = bundle.operations.find((o) => o.type === 'generation.updated')!
  assert.equal(
    Object.values(new ReplayTimeline(bundle).atSequence(first.sequence).generations!)[0].state,
    'preparing'
  )
  assert.equal(submissions, 2)
  const bad = structuredClone(bundle)
  Object.assign(bad.operations[first.sequence - 1].data, { providerId: 'rejected' })
  assert.throws(() => parseReplay(bad))
})
test('playback accents ignore starting assets, old writes after seek, and distinguish revisions', async () => {
  const b = parseReplay(
    JSON.parse(
      await readFile(new URL('../website/public/lighthouse.canvas-replay.json', import.meta.url), 'utf8')
    )
  )
  const seq = openingSequence(b)
  assert.ok(seq > 0)
  const effects = fileArrivals(b, b.presentation.segments)
  assert.equal(effects(5, seq, 0).size, 0)
  const { presentationAt } = await import('../src/core/operations.ts')
  for (const op of b.operations) {
    if (op.type !== 'fs.committed' || op.sequence <= seq) continue
    const at = presentationAt(b.presentation.segments, op.at)
    for (const c of op.data.changes)
      if (c.type === 'file.written') {
        assert.equal(
          effects(at + 100, op.sequence, 0).get(c.id)?.kind,
          c.expectedVersionId ? 'modified' : 'added'
        )
        assert.equal(effects(at + 100, op.sequence, at).size, 0)
        assert.equal(effects(at + 1800, op.sequence, 0).size, 0)
      }
  }
})

test('resumed media stays in its initiating project across tab changes, restarts and opt-out', async (t) => {
  const { root, other, history, restart } = await setup(t)
  const cwd = join(root, 'shots')
  await mkdir(cwd)
  const video = {
    jobId: 'local-video-1',
    kind: 'video' as const,
    outputPath: 'shot.mp4',
    recipe: { model: 'fixture', prompt: '微风', ratio: '16:9', size: '720p', references: [], seconds: 5 },
  }
  history.generation(root, cwd, { ...video, phase: '准备', state: 'preparing' })
  history.generation(other, cwd, { ...video, phase: '已提交', state: 'submitted' })
  const reopened = await restart()
  reopened.generation(other, cwd, { ...video, phase: '查询中', state: 'running' })
  reopened.generation(other, cwd, { ...video, phase: '生成失败', state: 'failed' })
  const list = await reopened.list(root)
  assert.equal(list.items.length, 2)
  const state = end(await reopened.load(root, list.items[0].id))
  assert.equal(state.generations![video.jobId].state, 'failed')
  assert.equal(state.generations![video.jobId].outputPath, 'shots/shot.mp4')
  assert.equal((await reopened.list(other)).items.length, 0)
  assert.equal((await reopened.list(cwd)).items.length, 0)
  await reopened.configure(root, false)
  const paused = await restart()
  paused.generation(other, cwd, { ...video, jobId: 'local-video-2', phase: '查询中', state: 'running' })
  assert.equal((await paused.list(cwd)).items.length, 0)
  assert.equal((await paused.list(root)).items.length, 2)
})

test('sequence zero keeps the original directory tree, code and separate unavailable entries after restart', async (t) => {
  const { root, history, restart } = await setup(t)
  const code = join(root, '工程', 'scenes', 'clip.cjs')
  await mkdir(join(root, '工程', 'scenes'), { recursive: true })
  await mkdir(join(root, '空目录'))
  await mkdir(join(root, '工程', 'node_modules'))
  await writeFile(join(root, '工程', 'node_modules', 'ignored.js'), 'dependency')
  await writeFile(join(root, '.env'), 'hidden')
  await writeFile(join(root, 'secret.ts'), 'sensitive')
  await writeFile(join(root, 'design.psd'), 'unsupported contents')
  await writeFile(join(root, 'large.mp4'), Buffer.alloc(13 * 1024 * 1024))
  await writeFile(join(root, '工程', 'main.rs'), 'fn main() {}')
  await writeFile(code, 'const frames = 24')
  const session: AgentSession = {
    projectRoot: root,
    cwd: root,
    id: 's',
    title: 'work',
    provider: 'codex',
    status: 'starting',
    activity: '',
    createdAt: 0,
    updatedAt: 0,
    requests: [],
    changes: [],
    messages: [{ role: 'user', id: 'u', text: 'start', at: 1 }],
  }
  history.session(session)
  await history.flush(root)
  session.messages.push({
    role: 'tool',
    id: 'cmd',
    at: 3,
    title: 'run',
    state: 'completed',
    text: 'node 工程/scenes/clip.cjs',
    references: [{ path: code, kind: 'file', name: 'clip.cjs' }],
  })
  history.session(session)
  await history.flush(root)
  await writeFile(code, 'const frames = 480')
  const output = join(root, '分镜.csv')
  await writeFile(output, '标题')
  history.edit(root, [output, code])
  const next = await restart()
  const item = (await next.list(root)).items[0]
  assert.equal(item.incomplete, true)
  await rm(join(root, '工程'), { recursive: true })
  const bundle = await next.load(root, item.id)
  assert.doesNotMatch(
    JSON.stringify(bundle),
    /node_modules|dependency|\.env|sensitive|secret\.ts|unsupported contents/
  )
  const start = new ReplayTimeline(bundle).atSequence(0)
  const versions = Object.values(start.versions)
  assert.deepEqual(versions.map((v) => v.path).sort(), [
    'design.psd',
    'large.mp4',
    '工程/main.rs',
    '工程/scenes/clip.cjs',
  ])
  assert.ok(Object.values(start.nodes).some((n) => n.name === '空目录'))
  const source = versions.find((v) => v.path.endsWith('.cjs'))!
  assert.equal(bundle.resources[source.resourceId].data, 'const frames = 24')
  const final = end(bundle)
  assert.equal(final.tools[0].referenceVersions?.[source.nodeId], source.id)
  assert.equal(final.nodes[source.nodeId].versionIds.length, 2)
  assert.equal(
    bundle.resources[final.versions[final.nodes[source.nodeId].versionIds[1]].resourceId].data,
    'const frames = 480'
  )
  assert.equal(Object.values(final.nodes).filter((n) => !n.deleted && n.kind === 'file').length, 5)
  const large = versions.find((v) => v.path.endsWith('mp4'))!
  assert.equal(bundle.resources[large.resourceId].encoding, 'external')
  assert.equal(bundle.resources[large.resourceId].size, 13 * 1024 * 1024)
  assert.equal(bundle.resources[large.resourceId].data, '')
  assert.throws(() => parseReplay(bundle), /文件夹/)
  const bad = structuredClone(bundle)
  bad.initial.versions[large.id].resourceId = 'missing'
  assert.throws(() => parseReplay(bad, { allowExternal: true }))
})

test('source references come from project tool inputs and remain scoped to the work directory', async (t) => {
  const { root, other } = await setup(t)
  const { sourceReferences } = await import('../src/main/agents/toolFiles.ts')
  const files = new Map(
    [
      ['工程/clip.cjs', 'a'],
      ['scene 1.py', 'b'],
    ].map(([n, v]) => [join(root, n), v])
  )
  const links = sourceReferences(
    root,
    {
      command: `/bin/zsh -lc 'cat 工程/clip.cjs "scene 1.py" && node 工程/clip.cjs && cat missing.js'`,
      paths: [join(other, 'outside.ts'), '工程/clip.cjs'],
    },
    files
  )
  assert.deepEqual(
    links.map((ref) => ref.name),
    ['clip.cjs', 'scene 1.py']
  )
  assert.deepEqual(sourceReferences(root, { cwd: other, paths: ['outside.js'] }, files), [])
})

test('a first direct overwrite or folder rename retains the opening version and descendants', async (t) => {
  const { root, history } = await setup(t)
  const old = join(root, '工程'),
    target = join(root, '归档')
  const script = join(old, '入口.ts')
  await mkdir(old)
  await writeFile(script, 'export const n = 1')
  await history.beforeEdit(root, old)
  const { rename } = await import('node:fs/promises')
  await rename(old, target)
  history.edit(root, [old, target])
  await history.flush(root)
  const path = join(target, '入口.ts')
  await writeFile(path, 'export const n = 2')
  history.edit(root, [path])
  const [item] = (await history.list(root)).items
  const bundle = await history.load(root, item.id)
  const state = end(bundle)
  const versions = Object.values(state.versions)
  assert.deepEqual(
    versions.map((v) => v.path),
    ['工程/入口.ts', '归档/入口.ts']
  )
  assert.equal(versions[0].nodeId, versions[1].nodeId)
  assert.equal(bundle.resources[versions[0].resourceId].data, 'export const n = 1')
  assert.equal(bundle.resources[versions[1].resourceId].data, 'export const n = 2')
})

test('an instruction during a tool stays in the same replay with the final tool result and no private drafts', async t => {
  const { root, history, restart } = await setup(t)
  const session: AgentSession = {
    projectRoot: root, cwd: root, id: 'session', title: 'follow-up', provider: 'codex',
    status: 'running', activity: 'working', createdAt: 0, updatedAt: 0, changes: [], requests: [],
    messages: [{ role: 'user', id: 'request', text: 'first', at: 1 }],
  }
  history.session(session)
  session.messages.push({role:'tool',id:'tool',title:'test',text:'working',state:'running',at:2})
  history.session(session)
  session.queue = [{id:'not-sent', text:'unsent-private', references:[]}]
  session.messages.push({role:'user',id:'extra',text:'second',steering:true,at:3})
  history.session(session)
  Object.assign(session.messages[1], {text:'finished',state:'completed'})
  session.messages.push({role:'assistant',id:'answer',text:'third',at:4})
  session.status = 'completed'
  history.session(session)
  const next = await restart()
  const items = (await next.list(root)).items
  assert.equal(items.length, 1)
  const bundle = await next.load(root, items[0].id)
  const state = end(bundle)
  assert.deepEqual(state.messages.map(m=>m.text), ['first','second','third'])
  assert.equal(state.tools[0].status, 'completed')
  assert.equal(state.tools[0].detail, 'finished')
  assert.ok(!JSON.stringify(bundle).includes('unsent-private'))
})

test('history is saved only while the project is being recorded, and a stopped recording closes the episode', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'project-replay-')))
  const root = join(base, 'project')
  await mkdir(root)
  let recording = false
  const history = new ProjectHistoryService(new ReplayJournal(join(base, 'private')), () => {}, () => recording)
  t.after(async () => {
    await history.close()
    await rm(base, { recursive: true, force: true })
  })
  const file = join(root, 'notes.md')
  await writeFile(file, 'draft')
  history.edit(root, [file])
  await history.beforeEdit(root, file)
  assert.equal(history.observing(root), false)
  await history.flush(root, true)
  assert.equal((await history.list(root)).items.length, 0)
  assert.equal(existsSync(join(base, 'private', 'media')), false)

  recording = true
  await writeFile(file, 'recorded')
  history.edit(root, [file])
  assert.equal(history.observing(root), true)
  recording = false
  await history.recordingStopped()
  assert.equal(history.observing(root), false)
  assert.equal((await history.list(root)).items.length, 1)

  // After the recording, edits start nothing new.
  await writeFile(file, 'after')
  history.edit(root, [file])
  assert.equal(history.observing(root), false)
  assert.equal((await history.list(root)).items.length, 1)
})
