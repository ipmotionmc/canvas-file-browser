import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { kindOf, type ProjectKind } from '../src/core/projects.ts'
import { mark, markFile, ProjectList } from '../src/main/projects.ts'

const kinds: ProjectKind[] = [{ key: 'user:tables', plugin: 'tables', kind: 'base', title: '多维表格', create: '新建多维表格', files: ['*.shing'], suffix: '.shing' }, { key: 'user:view', plugin: 'view', kind: 'only', title: '只看', files: ['*.xyz'] }]
async function setup(t: TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'projects-'))), userData = join(base, 'data'), documents = join(base, '文稿')
  await fs.mkdir(userData); await fs.mkdir(documents)
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  let changes = 0, now = kinds
  const make = async () => { const list = new ProjectList(userData, { kinds: () => now, documents, changed: () => { changes++ } }); await list.start(); return list }
  return { base, userData, documents, list: await make(), make, changes: () => changes, only: (some: ProjectKind[]) => { now = some } }
}

test('a new project is a folder where the user wants it, and says which plugin shows it', async t => {
  const { list, documents, base, make } = await setup(t)
  assert.equal(await list.place(), documents)
  const dir = await list.create(base, ' 拍摄/排期. ', 'tables/base')
  assert.equal(dir, join(base, '拍摄 排期'))
  assert.deepEqual(await fs.readdir(dir), ['.bohu'], 'the plugin makes its file when it is opened')
  assert.deepEqual(await mark(dir), { plugin: 'tables', kind: 'base', file: '拍摄 排期.shing' })
  assert.equal(await list.place(), base, 'the last place is offered again')
  assert.ok(!list.uses('tables'))
  await list.opened(dir)
  assert.ok(list.uses('tables') && list.brings(dir))
  await fs.mkdir(join(documents, '海岛日记'))
  await assert.rejects(list.create(documents, '海岛日记', 'tables/base'), /已有「海岛日记」/)
  assert.deepEqual(await fs.readdir(join(documents, '海岛日记')), [], 'what is there is left alone')
  await assert.rejects(list.create(documents, ' .. ', 'tables/base'), /填写项目名称/)
  await assert.rejects(list.create('somewhere', 'x', 'tables/base'), /位置/)
  await assert.rejects(list.create(join(base, '没有'), 'x', 'tables/base'), /不存在/)
  await assert.rejects(list.create(documents, 'x', 'view/only'), /不能新建/)
  await assert.rejects(list.create(documents, 'x', 'gone/base'), /没有启用/)
  assert.ok(!(await fs.readdir(documents)).includes('x'), 'nothing is left of what did not work')
  // After a restart, and in another place on the disk.
  const again = await make()
  assert.ok(again.uses('tables'))
  await fs.rename(dir, join(base, '搬走了'))
  await again.opened(join(base, '搬走了'))
  assert.equal(kindOf(kinds, (await again.list()).find((i) => i.path === join(base, '搬走了')))?.title, '多维表格')
})

test('without a kind it is an ordinary folder', async t => {
  const { list, documents } = await setup(t), dir = await list.create(documents, '灯塔', '')
  assert.deepEqual([await fs.readdir(dir), await mark(dir)], [[], undefined])
  await assert.rejects(list.create(documents, '灯塔', ''), /已有「灯塔」/)
})

test('one that is chosen first begins with what was chosen', async t => {
  const { list, documents, only } = await setup(t)
  only([...kinds, { key: 'user:tables', plugin: 'tables', kind: 'cloud', title: '云端', create: '云端', pick: true, files: ['*.link'], suffix: '.link' }])
  const dir = await list.create(documents, '排期', 'tables/cloud', '{"id":1}')
  assert.equal(await fs.readFile(join(dir, '排期.link'), 'utf8'), '{"id":1}')
  assert.deepEqual(await mark(dir), { plugin: 'tables', kind: 'cloud', file: '排期.link' })
  await assert.rejects(list.create(documents, '空的', 'tables/cloud'), /先选择内容/)
  assert.deepEqual(await fs.readdir(documents), ['排期'])
  assert.equal(list.named('a/b: c '), 'a b c')
})

test('a file that is there makes its folder a project, unless that would take in too much', async t => {
  const { list, base } = await setup(t), dir = join(base, '旧项目')
  await fs.mkdir(dir); await fs.writeFile(join(dir, 'a.shing'), 'x'); await fs.writeFile(join(dir, 'b.shing'), 'x'); await fs.writeFile(join(dir, 'c.txt'), 'x')
  assert.equal(await list.adopt(join(dir, 'a.shing'), 'tables/base'), dir)
  assert.equal((await mark(dir))?.file, 'a.shing')
  assert.equal(await list.adopt(join(dir, 'a.shing'), 'tables/base'), dir, 'again changes nothing')
  await assert.rejects(list.adopt(join(dir, 'b.shing'), 'tables/base'), /已经是「a.shing」/)
  await assert.rejects(list.adopt(join(dir, 'c.txt'), 'tables/base'), /不是「多维表格」的文件/)
  await assert.rejects(list.adopt(join(dir, 'gone.shing'), 'tables/base'), /不存在/)
})

test('a note in a folder that is not right counts for nothing', async t => {
  const { base } = await setup(t), write = async (value: unknown) => { await fs.mkdir(join(base, '.bohu'), { recursive: true }); await fs.writeFile(markFile(base), typeof value === 'string' ? value : JSON.stringify(value)) }
  const good = { version: 1, plugin: 'tables', kind: 'base', file: 'a.shing' }
  assert.equal(await mark(base), undefined)
  await write(good)
  assert.ok(await mark(base))
  for (const bad of ['{', { ...good, version: 2 }, { ...good, plugin: '../x' }, ...['../a.shing', '/etc/hosts', '.', 'x/../../a', 'C:\\a.shing', ''].map((file) => ({ ...good, file }))]) { await write(bad); assert.equal(await mark(base), undefined, JSON.stringify(bad)) }
})

test('the list keeps what was opened, takes over what the window remembered, and forgets only when asked', async t => {
  const { list, base, make, changes } = await setup(t), at = (name: string) => join(base, name)
  await list.opened(at('b'))
  assert.equal(changes(), 1)
  assert.deepEqual((await list.list([at('talk'), 'relative'], [at('a'), at('b'), 'no'])).map((i) => [i.path.slice(base.length + 1), i.listed]), [['b', true], ['a', true], ['talk', false]])
  await list.remove(at('a'))
  // Only the first time: what was removed does not come back from there.
  assert.deepEqual((await list.list([], [at('a')])).map((i) => i.path), [at('b')])
  assert.deepEqual((await (await make()).list([], [at('a')])).map((i) => i.path), [at('b')])
  await list.opened(at('c')); await list.opened(at('b'))
  assert.deepEqual((await list.list()).map((i) => i.path), [at('b'), at('c')])
})
