import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { referenceFiles } from '../src/main/agents/files.ts'
import { mention } from '../src/core/agent.ts'
import {
  filesIn,
  folderAbove,
  matchFiles,
  replaceSuggestion,
  suggestionQuery,
} from '../src/renderer/src/agent/composerSuggestions.ts'

test('prompt triggers respect CJK text, selection, addresses, and completed mentions', () => {
  for (const text of [
    'a.b@example.org',
    'https://a.com/@profile',
    'https://v.douyin.com/',
    ' /tmp/a',
    '用@「旧稿/图.jpg」',
    '用@图 继续',
    '@图\n',
  ]) {
    assert.equal(suggestionQuery(text, text.length), undefined, text)
  }
  assert.equal(suggestionQuery('用@图', 2, 3), undefined)
  assert.deepEqual(suggestionQuery('用@图', 3), { kind: 'file', from: 1, to: 3, value: '图' })
  assert.deepEqual(suggestionQuery('开场\n/分镜', 6), { kind: 'skill', from: 3, to: 6, value: '分镜' })
})

test('pick in the middle preserves both sides of an unfinished prompt and restores its caret', () => {
  const text = '🌁用@图做结尾'
  const label = mention({ name: '图.jpg' })
  assert.equal(label, '@「图.jpg」')
  assert.deepEqual(replaceSuggestion(text, suggestionQuery(text, 5)!, label + ' '), {
    text: '🌁用@「图.jpg」 做结尾',
    caret: ('🌁用' + label + ' ').length,
  })
})

test('file search prioritizes filename and keeps duplicate project-relative names distinct', () => {
  const files = ['桥.jpg/说明.md', '古桥.jpg', '桥.jpg.png', '1/桥.JPG', '2/桥.jpg'].map((path) => ({
    path: '/work/' + path,
    name: path.split('/').at(-1)!,
    kind: 'file' as const,
  }))
  assert.deepEqual(matchFiles(files, '/work', '桥.jpg'), [files[3], files[4], files[2], files[1], files[0]])
  assert.deepEqual(matchFiles(files, '/work', '1/桥'), [files[3]])
  assert.deepEqual(matchFiles(files, '/work', '', 2), files.slice(0, 2))
  assert.equal(matchFiles(files, '/work', 'work').length, 0)
})

test('bounded project name scan ignores private files and never follows symlinks outside the session', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'reference-index-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cwd = join(root, 'project')
  const other = join(root, 'other')
  for (const dir of [other, cwd, join(cwd, '素材'), join(cwd, 'node_modules')]) await mkdir(dir)
  for (const name of ['.env', 'layout.json', '分镜.csv', '素材/桥.jpg', 'node_modules/a.js'])
    await writeFile(join(cwd, name), '')
  await writeFile(join(other, 'private.txt'), '')
  await symlink(other, join(cwd, 'linked'), 'dir')
  await symlink(join(other, 'private.txt'), join(cwd, 'alias'))
  const { files, partial } = await referenceFiles(root, cwd)
  assert.equal(partial, false)
  assert.deepEqual(files.map((f) => f.name).sort(), ['分镜.csv', '桥.jpg', '素材'])
  assert.equal((await referenceFiles(root, cwd, 2)).partial, true)
  const shallow = await referenceFiles(root, cwd, 10, 1)
  assert.ok(shallow.partial && !shallow.files.some((f) => f.name === '桥.jpg'))
  await assert.rejects(referenceFiles(cwd, join(cwd, 'linked')), /工作目录无效/)
})

test('folders open level by level, whatever is in their names', () => {
  const at = (slash: string, root: string) => ['01 样本', '01 样本/夜 景', '01 样本/夜 景/a.png', '01 样本/b.png', '01 样本 2', '01 样本 2/c.png'].map((path) => ({
    path: root + slash + path.replaceAll('/', slash), name: path.split('/').at(-1)!, kind: /png$/.test(path) ? ('file' as const) : ('dir' as const),
  }))
  for (const [slash, cwd] of [['/', '/work'], ['\\', 'C:\\work']]) {
    const files = at(slash, cwd), names = (list: typeof files) => list.map((f) => f.name)
    // A folder whose name starts the same is another folder.
    assert.deepEqual(names(filesIn(files, files[0].path)), ['夜 景', 'b.png'])
    assert.deepEqual(names(filesIn(files, files[0].path, true)), ['夜 景', 'a.png', 'b.png'])
    assert.deepEqual(names(filesIn(files, files[1].path)), ['a.png'])
    assert.deepEqual(names(filesIn(files, cwd)), ['01 样本', '01 样本 2'])
    assert.equal(folderAbove(files[1].path, cwd), files[0].path)
    assert.equal(folderAbove(files[0].path, cwd), undefined)
  }
})
