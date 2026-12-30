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
  const home = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-skills-'))), project = join(home, 'project'), other = join(home, 'other'), state = { root: project as string | null, changes: 0, trashed: [] as string[], trash: true }
  await fs.mkdir(project); await fs.mkdir(other)
  const open = async () => {
    const store = new SkillStore({ userData: join(home, 'data'), builtin: join(import.meta.dirname, '../skills'), root: () => state.root, broadcast: () => { state.changes++ },
      trash: async (path) => { if (!state.trash) throw Error('no trash'); state.trashed.push(path); await fs.rm(path, { recursive: true }) } })
    await store.start({ handle: () => {} })
    t.after(() => store.dispose())
    return store
  }
  t.after(() => fs.rm(home, { recursive: true, force: true }))
  return { home, project, other, state, open, store: await open() }
}
const find = async (store: SkillStore, id: string) => (await store.list()).find((s) => s.id === id)

test('ours are text only, in order, and each can do what the app says', async (t) => {
  const { store } = await setup(t), list = await store.list()
  assert.equal(list.length, 14)
  assert.deepEqual(list.filter((s) => s.problem || s.files.length || s.ask), [])
  assert.deepEqual([list[0].id, list[0].capture, list[0].group], ['research', 'research', '采集'])
  assert.equal(list.find((s) => s.id === 'film-review')!.attach, true)
  assert.equal(await store.files('film-review'), undefined, 'inside the application there is nothing to read')
})

test('a folder is enough: found at once, with its files, and wrong ones say why', async (t) => {
  const { store, home } = await setup(t), own = join(home, 'data/skills')
  await put(join(own, 'map-video'), { 'SKILL.md': doc('map-video', '沙盘'), 'scripts/run.py': 'print(1)', 'references/a.md': 'a' })
  await put(join(own, 'broken'), { 'SKILL.md': 'no header' }); await put(join(own, 'notes'), { 'a.txt': 'x' })
  const skill = (await find(store, 'user:map-video'))!
  assert.deepEqual([skill.title, skill.group, skill.files, skill.ask], ['沙盘', '我的', ['references/a.md', 'scripts/run.py'], undefined])
  assert.match((await find(store, 'user:broken'))!.problem!, /文件头/); assert.equal(await find(store, 'user:notes'), undefined)
  assert.equal(await store.files(skill.id), join(own, 'map-video')); assert.equal(await store.files('user:gone'), undefined); assert.equal(await store.files(), undefined)
  // Never a way out of the folder.
  for (const id of ['user:../../project', 'user:..', 'user:.hidden', 'film-review']) assert.throws(() => store.dir(id), /找不到/)
  if (process.platform !== 'win32') {
    await fs.symlink(home, join(own, 'map-video/all'))
    assert.match((await find(store, 'user:map-video'))!.problem!, /不能包含链接/)
  }
})

test("a project's skill is asked about, again when anything in it changes, and only then takes a name", async (t) => {
  const { store, project, other, state, open } = await setup(t), dir = join(project, '.bohu/skills/story')
  await put(dir, { 'SKILL.md': doc('story', '本项目分镜'), 'scripts/a.sh': 'echo 1' })
  let skill = (await find(store, 'project:story'))!
  assert.deepEqual([skill.ask, skill.group], ['new', '项目'])
  assert.ok(await find(store, 'story'), 'ours stays until this one may be used')
  await assert.rejects(store.files(skill.id), /有变化/); await assert.rejects(store.allow(skill.id, 'other'), /重新确认/); await assert.rejects(store.copy(skill.id), /先确认/)
  await store.allow(skill.id, skill.digest!)
  assert.equal((await find(store, 'project:story'))!.ask, undefined); assert.equal(await find(store, 'story'), undefined)
  assert.equal(await store.files(skill.id), dir)
  assert.equal((await find(await open(), 'project:story'))!.ask, undefined, 'remembered')
  await fs.writeFile(join(dir, 'scripts/a.sh'), 'echo 2')
  skill = (await find(store, 'project:story'))!
  assert.equal(skill.ask, 'changed'); await assert.rejects(store.files(skill.id), /有变化/)
  await store.allow(skill.id, skill.digest!)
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
  const { store } = await setup(t), old = [{ id: 'a', group: '我的', title: '选题', summary: 's', instructions: 'i' }, { id: 'b', group: '我的', title: '选题', summary: 's', instructions: 'other', slug: 'topic' }, { title: '', summary: '', instructions: '' }]
  assert.deepEqual(await store.adopt(old), ['']); assert.deepEqual(await store.adopt(old), [''])
  assert.deepEqual((await store.list()).filter((s) => s.scope === 'user').map((s) => [s.title, s.instructions]).sort(), [['选题', 'i'], ['选题', 'other']])
})

test('an agent hears where the files are, and only the skill of this turn', () => {
  const input = validateInput({ sessionId: 's', text: '做', references: [], skill: { title: '沙盘', instructions: '先运行 scripts/run.py', id: 'user:map' } })
  assert.equal(input.skill!.id, 'user:map')
  assert.match(userPrompt(input, [], '/skills/map'), /仅本轮使用技能「沙盘」[^]*scripts\/run\.py[^]*"\/skills\/map"/)
  assert.doesNotMatch(userPrompt(input, []), /这个文件夹/); assert.doesNotMatch(userPrompt({ ...input, skill: undefined }, [], '/skills/map'), /这个文件夹/)
  assert.throws(() => validateInput({ ...input, skill: { ...input.skill!, id: 5 as never } }))
})
