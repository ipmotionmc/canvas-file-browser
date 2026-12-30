import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SkillStore } from '../src/main/skills/store.ts'
import { userPrompt, validateInput } from '../src/main/agents/prompt.ts'

const doc = (name: string, title = name, body = '正文') => `---\nname: ${name}\ndescription: 说明\nmetadata:\n  display-name: ${title}\n---\n\n${body}\n`
const put = async (dir: string, files: Record<string, string>) => { for (const [path, text] of Object.entries(files)) { await fs.mkdir(join(dir, path, '..'), { recursive: true }); await fs.writeFile(join(dir, path), text) } }
async function setup(t: TestContext) {
  const home = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-skills-'))), project = join(home, 'project'), other = join(home, 'other'), state = { root: project as string | null, changes: 0, trashed: [] as string[], trash: true, library: undefined as string | undefined }
  await fs.mkdir(project); await fs.mkdir(other)
  const open = async () => {
    const store = new SkillStore({ userData: join(home, 'data'), library: state.library, root: () => state.root, broadcast: () => { state.changes++ },
      trash: async (path) => { if (!state.trash) throw Error('no trash'); state.trashed.push(path); await fs.rm(path, { recursive: true }) } })
    await store.start({ handle: () => {} })
    t.after(() => store.dispose())
    return store
  }
  t.after(() => fs.rm(home, { recursive: true, force: true }))
  return { home, project, other, state, open, store: await open() }
}
const find = async (store: SkillStore, id: string) => (await store.list()).find((s) => s.id === id)

test('a folder is enough: found at once, with its files, and wrong ones say why', async (t) => {
  const { store, home } = await setup(t), own = join(home, 'data/skills')
  await put(join(own, 'map-video'), { 'SKILL.md': doc('map-video', '沙盘'), 'scripts/run.py': 'print(1)', 'references/a.md': 'a' })
  await put(join(own, 'broken'), { 'SKILL.md': 'no header' }); await put(join(own, 'notes'), { 'a.txt': 'x' })
  const skill = (await find(store, 'user:map-video'))!
  assert.deepEqual([skill.title, skill.scope, skill.files, skill.ask], ['沙盘', 'user', ['references/a.md', 'scripts/run.py'], undefined])
  assert.match((await find(store, 'user:broken'))!.problem!, /文件头/); assert.equal(await find(store, 'user:notes'), undefined)
  assert.equal(await store.files(skill.id), join(own, 'map-video')); assert.equal(await store.files('user:gone'), undefined); assert.equal(await store.files(), undefined)
  // Never a way out of the folder.
  for (const id of ['user:../../project', 'user:..', 'user:.hidden', 'map-video']) assert.throws(() => store.dir(id), /找不到/)
  if (process.platform !== 'win32') {
    await fs.symlink(home, join(own, 'map-video/all'))
    assert.match((await find(store, 'user:map-video'))!.problem!, /不能包含链接/)
  }
})

test("a project's skill is asked about, again when anything in it changes, and only then takes a name", async (t) => {
  const { store, project, other, state, open } = await setup(t), dir = join(project, '.bohu/skills/story')
  await put(dir, { 'SKILL.md': doc('story', '本项目分镜'), 'scripts/a.sh': 'echo 1' })
  const mine = await store.save({ scope: 'user', title: 'story', summary: '', instructions: '我的' })
  let skill = (await find(store, 'project:story'))!
  assert.deepEqual([skill.ask, skill.scope], ['new', 'project'])
  assert.ok(await find(store, mine), 'one\'s own stays until this one may be used')
  await assert.rejects(store.files(skill.id), /有变化/); await assert.rejects(store.allow(skill.id, 'other'), /重新确认/); await assert.rejects(store.copy(skill.id), /先确认/)
  await store.allow(skill.id, skill.digest!)
  assert.equal((await find(store, 'project:story'))!.ask, undefined); assert.equal(await find(store, mine), undefined)
  assert.equal(await store.files(skill.id), dir)
  assert.equal((await find(await open(), 'project:story'))!.ask, undefined, 'remembered')
  await fs.writeFile(join(dir, 'scripts/a.sh'), 'echo 2')
  skill = (await find(store, 'project:story'))!
  assert.equal(skill.ask, 'changed'); await assert.rejects(store.files(skill.id), /有变化/)
  await store.allow(skill.id, skill.digest!)
  await store.remove(mine)
  assert.equal(await store.copy(skill.id), 'user:story'); assert.deepEqual((await find(store, 'user:story'))?.files, undefined, 'the one in the project goes first')
  // The same folder in another project is another matter.
  await fs.cp(join(project, '.bohu'), join(other, '.bohu'), { recursive: true }); state.root = other
  assert.equal((await find(store, 'project:story'))!.ask, 'new'); assert.deepEqual((await find(store, 'user:story'))!.files, ['scripts/a.sh'])
  state.root = null
  assert.equal(await find(store, 'project:story'), undefined); assert.equal(await store.files('project:story'), undefined)
})

test('writing, editing, importing and removing', async (t) => {
  const { store, home, project, state } = await setup(t), own = join(home, 'data/skills')
  const made = await store.save({ scope: 'user', title: '开头分析', summary: '找开头', instructions: '看前三秒' })
  assert.match(made, /^user:skill-[a-f0-9]{6}$/)
  const shared = await store.save({ scope: 'project', title: 'Hook Check', summary: '', instructions: 'x' })
  assert.equal(shared, 'project:hook-check'); assert.equal((await find(store, shared))!.ask, undefined, 'written here')
  assert.equal(await store.save({ scope: 'project', title: 'Hook check', summary: '', instructions: 'y' }), 'project:hook-check-2')
  await store.save({ id: shared, scope: 'project', title: 'Hook Check', summary: '新说明', instructions: 'z' })
  assert.deepEqual([(await find(store, shared))!.summary, (await find(store, shared))!.instructions, (await find(store, shared))!.ask], ['新说明', 'z', undefined])
  // Editing the text of one that nobody agreed to is no agreement.
  await put(join(project, '.bohu/skills/given'), { 'SKILL.md': doc('given'), 'run.sh': 'x' })
  await store.save({ id: 'project:given', scope: 'project', title: 'given', summary: '说明', instructions: 'mine' })
  assert.equal((await find(store, 'project:given'))!.ask, 'new')
  await assert.rejects(store.save({ scope: 'user', title: '长', summary: '', instructions: '字'.repeat(50_000) })); await assert.rejects(store.save({ scope: 'user', title: ' ', summary: '', instructions: 'x' }))

  const from = join(home, 'from')
  await put(from, { 'one/SKILL.md': doc('one'), 'one/assets/a.bin': '1', 'two/SKILL.md': doc('two'), 'bad/SKILL.md': 'x', 'none/a.txt': '' })
  const result = await store.take(from)
  assert.deepEqual(result.made.sort(), ['user:one', 'user:two']); assert.match(result.failed.join(), /^bad：/)
  assert.match((await store.take(join(from, 'one'))).failed[0], /同名/); await assert.rejects(store.take(join(from, 'none')), /没有 SKILL\.md/)
  assert.deepEqual((await find(store, 'user:one'))!.files, ['assets/a.bin']); assert.deepEqual((await fs.readdir(own)).filter((n) => n.startsWith('.')), [])

  await store.remove('user:one'); assert.deepEqual(state.trashed, [join(own, 'one')])
  state.trash = false; await store.remove('user:two')
  assert.equal(await find(store, 'user:two'), undefined); assert.ok(await fs.readFile(join(home, 'data/removed-skills/two/SKILL.md'), 'utf8'))
})

test('skills of earlier versions move into folders once', async (t) => {
  const { store } = await setup(t), old = [{ id: 'a', title: '选题', summary: 's', instructions: 'i' }, { id: 'b', title: '选题', summary: 's', instructions: 'other', slug: 'topic' }, { title: '', summary: '', instructions: '' }]
  assert.deepEqual(await store.adopt(old), ['']); assert.deepEqual(await store.adopt(old), [''])
  assert.deepEqual((await store.list()).map((s) => [s.title, s.instructions]).sort(), [['选题', 'i'], ['选题', 'other']])
})

test('an agent hears where the files are, and only the skill of this turn', () => {
  const input = validateInput({ sessionId: 's', text: '做', references: [], skill: { title: '沙盘', instructions: '先运行 scripts/run.py', id: 'user:map' } })
  assert.equal(input.skill!.id, 'user:map')
  assert.match(userPrompt(input, [], '/skills/map'), /仅本轮使用技能「沙盘」[^]*scripts\/run\.py[^]*"\/skills\/map"/)
  assert.doesNotMatch(userPrompt(input, []), /这个文件夹/); assert.doesNotMatch(userPrompt({ ...input, skill: undefined }, [], '/skills/map'), /这个文件夹/)
  assert.throws(() => validateInput({ ...input, skill: { ...input.skill!, id: 5 as never } }))
})

test('the library offers skills, and installing one makes it one\'s own', async (t) => {
  const { state, open, home } = await setup(t), own = join(home, 'data/skills'), library = state.library = join(home, 'library')
  await fs.cp(join(import.meta.dirname, '../skills'), library, { recursive: true })
  let store = await open()
  const offered = await store.list()
  assert.ok(offered.length >= 10); assert.deepEqual(offered.filter((s) => s.scope !== 'library' || s.problem), [])
  assert.equal(offered[0].id, 'library:storyboard-production'); assert.equal(await store.files(offered[0].id), undefined)
  assert.throws(() => store.dir(offered[0].id), /找不到/)
  await put(join(library, 'film-review'), { 'scripts/frames.py': 'print(1)' })
  assert.equal(await store.install('library:film-review'), 'user:film-review')
  assert.equal(await find(store, 'library:film-review'), undefined); assert.equal(await store.files('user:film-review'), join(own, 'film-review'), 'with everything beside it')
  assert.equal((await find(store, 'user:film-review'))!.update, undefined); await assert.rejects(store.install('library:film-review'), /同名/)
  for (const id of ['library:../x', 'library:.x', 'library:none', 'film-review', 'project:film-review']) await assert.rejects(store.install(id), /找不到/)

  // The application brings another version of it.
  await put(join(library, 'film-review'), { 'scripts/frames.py': 'print(2)' }); store = await open()
  assert.equal((await find(store, 'user:film-review'))!.update, 'new'); await store.install('user:film-review')
  assert.equal(await fs.readFile(join(own, 'film-review/scripts/frames.py'), 'utf8'), 'print(2)'); assert.equal((await find(store, 'user:film-review'))!.update, undefined)
  // Changed here: said so, never replaced by itself, and what was here goes to the trash.
  await store.save({ id: 'user:film-review', scope: 'user', title: '我的审阅', summary: '', instructions: '我的做法' })
  assert.equal((await find(store, 'user:film-review'))!.update, undefined, 'nothing newer to take')
  await put(join(library, 'film-review'), { 'scripts/frames.py': 'print(3)' })
  assert.deepEqual([(await find(store, 'user:film-review'))!.update, (await find(store, 'user:film-review'))!.instructions], ['edited', '我的做法'])
  state.trashed.length = 0; await store.install('user:film-review')
  assert.deepEqual(state.trashed, [join(own, 'film-review')]); assert.notEqual((await find(store, 'user:film-review'))!.instructions, '我的做法')
  await store.remove('user:film-review'); assert.ok(await find(store, 'library:film-review'), 'can be installed again')
  // One of the same name that somebody wrote is left alone.
  await put(join(own, 'story'), { 'SKILL.md': doc('story', '我写的') })
  assert.equal((await find(store, 'user:story'))!.update, undefined); assert.equal(await find(store, 'library:story'), undefined); await assert.rejects(store.install('library:story'), /同名/)
})

test('skills of the library name tools that exist', async () => {
  const { descriptions } = await import('../src/main/media/contracts.ts'), tools = new Set([...Object.keys(descriptions), 'douyin_workspace'])
  for (const name of await fs.readdir(join(import.meta.dirname, '../skills'))) {
    const text = await fs.readFile(join(import.meta.dirname, '../skills', name, 'SKILL.md'), 'utf8')
    for (const [tool] of text.matchAll(/\b(?:media|douyin|canvas)_[a-z_]+/g)) assert.ok(tools.has(tool), name + ' names ' + tool)
  }
})
