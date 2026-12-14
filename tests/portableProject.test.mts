import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AgentSession } from '../src/core/agent.ts'
import { ProjectSessions } from '../src/main/agents/projectSessions.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { RecordingService } from '../src/main/recording/service.ts'
import { snapshotFiles } from '../src/main/agents/files.ts'
import { listDir } from '../src/main/localSource.ts'
import { emptyLayout } from '../src/core/directoryLayout.ts'
import { readProjectLayout, saveProjectLayouts } from '../src/main/projectLayout.ts'
import { parseReplay } from '../src/core/operations.ts'

async function fixture(t: TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'project-history-')))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const root = join(base, '创作'),
    cwd = join(root, '镜头'),
    home = join(base, 'local'),
    clone = join(base, '副本')
  await fs.mkdir(cwd, { recursive: true })
  await fs.mkdir(home)
  const file = { path: join(cwd, '分镜.csv'), name: '分镜.csv', kind: 'file' as const }
  await fs.writeFile(file.path, '内容')
  const session: AgentSession = {
    id: randomUUID(),
    projectRoot: root,
    cwd,
    title: '从分镜到成片',
    createdAt: 1,
    updatedAt: 2,
    status: 'completed',
    provider: 'codex',
    providerSessionId: 'local-provider-thread',
    mediaToolsVersion: 5,
    activity: '已完成',
    requests: [{ id: 'secret', kind: 'approval', title: 'private-question' }],
    messages: [
      { id: 'q', text: '参考分镜', role: 'user', references: [file], at: 1 },
      { id: 'a', role: 'assistant', text: '已完成', at: 2 },
      { id: 'result', role: 'tool', text: 'ok', state: 'completed', at: 3, assemblyStep: { file } },
    ],
    changes: [{ ...file, kind: 'added' }],
  }
  const path = join(root, '.canvas', 'sessions', session.id + '.json')
  return { base, root, cwd, home, clone, session, path }
}

test('legacy migration is idempotent, portable and keeps account handles local', async (t) => {
  const { base, root, home, clone, session, path } = await fixture(t)
  const original = JSON.stringify({ version: 1, sessions: [session] })
  await fs.writeFile(join(home, 'agent-sessions.json'), original)
  const first = new ProjectSessions(home)
  assert.equal((await first.load(root)).length, 1)
  assert.equal(await fs.readFile(join(home, 'agent-sessions.json'), 'utf8'), original)
  const content = await fs.readFile(path, 'utf8')
  assert.ok(
    !content.includes(base) &&
      !content.includes('local-provider-thread') &&
      !content.includes('private-question')
  )
  assert.equal(JSON.parse(content).cwd, '镜头')
  assert.equal((await fs.readdir(join(root, '.canvas', 'changesets'))).length, 1)
  assert.ok(!(await fs.readFile(join(home, 'agent-projects.json'), 'utf8')).includes('参考分镜'))
  const restarted = await new ProjectSessions(home).load(root)
  assert.equal(restarted.length, 1)
  assert.equal(restarted[0].providerSessionId, 'local-provider-thread')
  await fs.cp(root, clone, { recursive: true })
  const copied = (await new ProjectSessions(join(base, 'other')).load(clone))[0]
  assert.equal(copied.providerSessionId, undefined)
  assert.deepEqual(copied.requests, [])
  assert.equal(copied.cwd, join(clone, '镜头'))
  for (const f of [
    copied.changes[0],
    copied.messages[0].references![0],
    copied.messages[2].assemblyStep!.file!,
  ])
    assert.equal(f.path, join(clone, '镜头', '分镜.csv'))
  const siblings = await new ProjectSessions(home).load(clone)
  assert.equal(new Set(siblings.map((s) => s.id)).size, 2)
  assert.deepEqual(
    (await listDir(root)).map((e) => e.name),
    ['镜头']
  )
  assert.equal((await snapshotFiles(root)).files.size, 1)
})

test('project switch loads a copied chat without running it and resumes with local text context', async (t) => {
  const { base, home, root, session } = await fixture(t)
  await new ProjectSessions(home).save([session])
  let current = base,
    runs = 0,
    prompt = ''
  const run = async (_exe: string, s: AgentSession, text: string) => {
    runs++
    prompt = text
    assert.equal(s.providerSessionId, undefined)
  }
  const app = new AgentService({
    directory: join(base, 'another-profile'),
    currentRoot: () => current,
    emit: () => {},
    detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }],
    runners: { codex: run, claude: run },
  })
  await app.initialize()
  assert.equal(app.snapshot().sessions.length, 0)
  await app.openProject(root)
  current = root
  const chat = app.snapshot().sessions[0]
  assert.ok(chat)
  assert.equal(runs, 0)
  await app.send({ sessionId: chat.id, text: '继续', references: [] })
  for (let n = 0; n < 100 && !runs; n++) await new Promise((r) => setTimeout(r, 10))
  await app.dispose()
  assert.equal(runs, 1)
  assert.match(prompt, /参考分镜/)
  assert.match(prompt, /继续/)
})

test('untrusted metadata cannot redirect writes or restore running tasks and approvals', async (t) => {
  const { home, root, session, path, clone } = await fixture(t)
  await fs.symlink(home, join(root, '.canvas'))
  await assert.rejects(new ProjectSessions(home).save([session]), /真实文件夹/)
  assert.equal(
    (await saveProjectLayouts([{ path: root, expectedRevision: null, document: emptyLayout() }])).ok,
    false
  )
  await fs.unlink(join(root, '.canvas'))
  await new ProjectSessions(home).save([session])
  const raw = JSON.parse(await fs.readFile(path, 'utf8'))
  const fake = randomUUID()
  await fs.writeFile(
    join(root, '.canvas', 'sessions', fake + '.json'),
    JSON.stringify({ ...raw, id: fake, cwd: '../local' })
  )
  await fs.writeFile(
    path,
    JSON.stringify({ ...raw, status: 'running', providerSessionId: 'forged', requests: session.requests })
  )
  const fresh = new ProjectSessions(clone)
  const list = await fresh.load(root)
  assert.equal(list.length, 1)
  assert.ok(fresh.warnings.size)
  assert.equal(list[0].status, 'stopped')
  assert.equal(list[0].providerSessionId, undefined)
  assert.deepEqual(list[0].requests, [])
  await fs.writeFile(path, 'external edit')
  await assert.rejects(fresh.save([{ ...list[0], title: 'changed' }]), /其他客户端修改/)
  assert.equal(await fs.readFile(path, 'utf8'), 'external edit')
})

test('a broken timestamp cannot hide another chat with a valid POSIX filename', { skip: process.platform === 'win32' }, async (t) => {
  const { home, root, session, clone } = await fixture(t)
  const ref = session.messages[0].references![0]
  ref.name = '镜头 01:15.csv'
  ref.path = join(session.cwd, ref.name)
  await new ProjectSessions(home).save([session])
  const dir = join(root, '.canvas', 'sessions')
  const raw = JSON.parse(await fs.readFile(join(dir, session.id + '.json'), 'utf8'))
  const id = randomUUID()
  await fs.writeFile(join(dir, id + '.json'), JSON.stringify({ ...raw, id, updatedAt: 1e20 }))
  const store = new ProjectSessions(clone)
  const sessions = await store.load(root)
  assert.equal(sessions.length, 1)
  assert.equal(store.warnings.size, 1)
  assert.deepEqual(sessions[0].messages[0].references, [ref])
})

test('legacy layout survives migration, undo and a directory move', async (t) => {
  const { root, clone } = await fixture(t)
  const doc = { ...emptyLayout(), title: '原版' }
  await fs.writeFile(join(root, 'layout.json'), JSON.stringify(doc))
  const before = await readProjectLayout(root)
  assert.equal(before.document?.title, '原版')
  const after = await saveProjectLayouts([
    { path: root, document: { ...doc, title: '新版' }, expectedRevision: before.revision },
  ])
  assert.ok(after.ok)
  assert.equal(after.snapshots[0].path, root)
  await fs.rename(root, clone)
  assert.equal((await readProjectLayout(clone)).document?.title, '新版')
  const undo = await saveProjectLayouts([
    { path: clone, document: null, expectedRevision: after.snapshots[0].snapshot.revision },
  ])
  assert.ok(undo.ok)
  assert.equal((await readProjectLayout(clone)).document, null)
})

test('replay stays in the original project even if the user switches during recording', async (t) => {
  const { root, home, clone } = await fixture(t)
  let current = root
  const rec = new RecordingService(home, () => current)
  await rec.start(root)
  current = clone
  const saved = await rec.stop()
  assert.ok(saved.path.startsWith(join(root, '.canvas', 'changesets') + '/'))
  const bundle = parseReplay(JSON.parse(await fs.readFile(saved.path, 'utf8')))
  await fs.cp(root, clone, { recursive: true })
  await rec.resume(clone, bundle)
  const next = await rec.stop()
  assert.ok(next.path.startsWith(join(clone, '.canvas', 'changesets') + '/'))
  assert.ok(
    parseReplay(JSON.parse(await fs.readFile(next.path, 'utf8'))).operations.length > bundle.operations.length
  )
})
