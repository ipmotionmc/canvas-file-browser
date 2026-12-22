import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentSession } from '../src/core/agent.ts'
import { ProjectSessions } from '../src/main/agents/projectSessions.ts'
import { branch, FolderSpace, publish, shareSession, type SharedSession } from '../src/main/agents/sharedSession.ts'

async function setup(t: TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'shared-session-')))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const root = join(base, '甲的项目'), cwd = join(root, '第一集'), other = join(base, '乙的项目'), folder = join(base, '共享盘')
  await fs.mkdir(join(root, '.canvas', 'images'), { recursive: true })
  await fs.mkdir(cwd)
  await fs.mkdir(other)
  const picture = createHash('sha256').update('shot').digest('hex') + '.png'
  await Promise.all([[join(root, '人物.png'), 'hero'], [join(cwd, '成片.mp4'), 'film'], [join(cwd, '说明.md'), 'notes'], [join(root, 'CLAUDE.md'), 'rules'],
    [join(cwd, '后来.png'), 'later'], [join(root, '.canvas', 'images', picture), 'shot']].map(([path, data]) => fs.writeFile(path, data)))
  const job = { jobId: randomUUID(), kind: 'video', state: 'succeeded', phase: '完成', outputPath: '成片.mp4', references: [], createdAt: 1, updatedAt: 2 }
  const session: AgentSession = {
    id: randomUUID(), projectRoot: root, cwd, title: '灯塔', provider: 'codex', providerSessionId: 'private-thread', createdAt: 1, updatedAt: 9, status: 'completed', activity: '完成',
    requests: [{ id: 'r', kind: 'approval', title: 'private-approval', detail: '' }], queue: [{ id: randomUUID(), text: 'private-draft', references: [] }],
    changes: [{ path: join(cwd, '成片.mp4'), name: '成片.mp4', kind: 'added' }],
    messages: [
      { id: 'u1', role: 'user', at: 1, text: '参考 ' + root + '/人物.png', references: [{ path: join(root, '人物.png'), name: '人物.png', kind: 'file' }, { path: join(root, '丢了.png'), name: '丢了.png', kind: 'file' }],
        skill: { title: '写脚本', instructions: 'private-skill' } },
      { id: 't1', role: 'tool', at: 2, title: 'cat ~/.ssh/config', text: 'private-output', state: 'completed', images: [picture] },
      { id: 'media-job:' + job.jobId, role: 'tool', at: 3, title: '生视频', text: JSON.stringify(job), state: 'completed' },
      { id: 'a1', role: 'assistant', at: 4, text: '见 [说明](说明.md)、[规则](../CLAUDE.md)、[网页](https://example.com/a) 和 [没有](x.md)' },
      { id: 'u2', role: 'user', at: 5, text: '再改', references: [{ path: join(cwd, '后来.png'), name: '后来.png', kind: 'file' }] },
    ],
  }
  return { base, root, cwd, other, folder, picture, session, space: new FolderSpace(folder) }
}

test('a shared conversation carries its files by content and leaves private data behind', async t => {
  const { base, session, picture } = await setup(t)
  const value = await shareSession(session, 'a1')
  const text = JSON.stringify(value)
  assert.doesNotMatch(text, /private-|u2|后来/)
  assert.ok(!text.includes(base))
  assert.deepEqual(value.assets.map(a => a.path).sort(), ['人物.png', '第一集/成片.mp4', '第一集/说明.md', picture].sort())
  assert.deepEqual(value.missing, ['丢了.png'])
  assert.equal(value.session.messages[1].title, 'cat ~/.ssh/config')
  await assert.rejects(shareSession(session, 'nope'), /找不到/)
})

test('someone else continues it as an independent branch with the same files', async t => {
  const { base, other, folder, session, space, picture, root, cwd } = await setup(t)
  const { id } = await publish(session, space, 'a1')
  const assets = await fs.readdir(join(folder, 'assets'))
  let sent = 0
  const counted = Object.assign(Object.create(space), { putAsset: async (...args: Parameters<FolderSpace['putAsset']>) => { sent++; return space.putAsset(...args) } })
  await publish(session, counted)
  assert.equal(sent, 1, 'only the picture from the later message is new')
  assert.equal((await fs.readdir(join(folder, 'assets'))).length, assets.length + 1)

  // Nothing of the receiver is replaced.
  await fs.writeFile(join(other, '人物.png'), 'mine')
  const result = await branch(space, id, other)
  assert.deepEqual([result.kept, result.missing], [['人物.png'], ['丢了.png']])
  assert.equal(await fs.readFile(join(other, '人物.png'), 'utf8'), 'mine')
  assert.equal(await fs.readFile(join(other, '第一集', '成片.mp4'), 'utf8'), 'film')
  assert.equal(await fs.readFile(join(other, '.canvas', 'images', picture), 'utf8'), 'shot')
  const copy = result.session
  assert.notEqual(copy.id, session.id)
  assert.deepEqual({ session: copy.origin!.session, message: copy.origin!.message }, { session: session.id, message: 'a1' })
  assert.deepEqual([copy.cwd, copy.providerSessionId, copy.requests.length, copy.queue], [join(other, '第一集'), undefined, 0, undefined])
  assert.equal(copy.messages[0].references![0].path, join(other, '人物.png'))

  // The origin survives being saved, copied and opened elsewhere.
  const home = join(base, 'home')
  await new ProjectSessions(home).save([copy])
  const [reopened] = await new ProjectSessions(join(base, 'home2')).load(other)
  assert.deepEqual(reopened.origin, copy.origin)
  // A branch in the original project reuses the files that are already there.
  const same = await branch(space, id, root)
  assert.deepEqual([same.kept, same.session.cwd], [[], cwd])
})

test('a hostile or damaged share is refused', async t => {
  const { base, other, folder, session, space } = await setup(t)
  const value = await shareSession(session, 'a1'), good = value.assets[0]
  await publish(session, space)
  const attempt = (change: (v: SharedSession) => void) => { const v = structuredClone(value); change(v); return space.put(v).then(id => branch(space, id, other)) }
  for (const path of ['CLAUDE.md', 'a/agents.md', '.git/hooks/post-checkout', '../out.txt', '/etc/x', '.canvas/sessions/x.json'])
    await assert.rejects(attempt(v => { v.assets = [good, { ...good, path }] }), undefined, path)
  await assert.rejects(attempt(v => { v.assets = [{ ...good, kind: 'screenshot', path: '../x.png' }] }))
  await assert.rejects(attempt(v => { v.session.cwd = '../..' }))
  assert.deepEqual(await fs.readdir(other), [], 'nothing is written before every path has been checked')
  await fs.mkdir(join(base, 'outside'))
  await fs.symlink(join(base, 'outside'), join(other, '第一集'))
  await assert.rejects(attempt(() => {}), /超出项目范围/)
  assert.deepEqual(await fs.readdir(join(base, 'outside')), [])
  await fs.writeFile(join(folder, 'assets', good.hash.slice(7)), 'tampered')
  await fs.rm(join(other, good.path), { force: true })
  await assert.rejects(attempt(v => { v.assets = [good] }), /不一致/)
  await assert.rejects(fs.access(join(other, good.path)))
})
