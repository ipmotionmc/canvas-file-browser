import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mention, type AgentReference } from '../src/core/agent.ts'
import { agentDirectory, imageType, savePastedImages, screenshotName } from '../src/main/agents/pastedImages.ts'
import { clipboardImages } from '../src/renderer/src/agent/pastedImages.ts'
import { withoutMention } from '../src/renderer/src/agent/mentionKeys.ts'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9])
const at = new Date(2026, 11, 27, 14, 3, 30)

async function folder(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'paste-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { dir }
}

test('pictures are known by their bytes, not their names', () => {
  assert.equal(imageType(PNG), '.png')
  assert.equal(imageType(JPEG), '.jpg')
  assert.equal(imageType(Buffer.from('GIF89a')), '.gif')
  assert.equal(imageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), '.webp')
  assert.equal(imageType(Buffer.from('<svg/>')), undefined)
  assert.equal(screenshotName(at, '.png'), '截图 2026-12-27 14.03.png')
})

test('a pasted screenshot is saved under attachments with a readable name, and a second one beside it', async t => {
  const tmp = await folder(t)
  const refs = await savePastedImages(tmp.dir, [{ data: PNG.toString('base64') }, { data: JPEG.toString('base64'), name: 'image.png' }], at)
  assert.deepEqual(refs.map(r => r.name), ['截图 2026-12-27 14.03.png', '截图 2026-12-27 14.03.jpg'])
  assert.deepEqual(refs.map(r => r.path), refs.map(r => join(tmp.dir, 'attachments', r.name)))
  assert.deepEqual(await readFile(refs[0].path), PNG)
  const again = await savePastedImages(tmp.dir, [{ data: PNG.toString('base64') }], at)
  assert.equal(again[0].name, '截图 2026-12-27 14.03 2.png')
  assert.deepEqual((await readdir(join(tmp.dir, 'attachments'))).length, 3)
})

test('a copied file is used where it is inside the folder, and copied under its own name from outside', async t => {
  const tmp = await folder(t)
  const outside = await folder(t)
  await mkdir(join(tmp.dir, '素材'))
  await writeFile(join(tmp.dir, '素材', '封面.png'), PNG)
  await writeFile(join(outside.dir, '参考 图.jpeg'), JPEG)
  const refs = await savePastedImages(tmp.dir, [
    { data: PNG.toString('base64'), name: '封面.png', path: join(tmp.dir, '素材', '封面.png') },
    { data: JPEG.toString('base64'), name: '参考 图.jpeg', path: join(outside.dir, '参考 图.jpeg') },
  ], at)
  assert.deepEqual(refs, [
    { path: join(tmp.dir, '素材', '封面.png'), name: '封面.png', kind: 'file' },
    { path: join(tmp.dir, 'attachments', '参考 图.jpg'), name: '参考 图.jpg', kind: 'file' },
  ] satisfies AgentReference[])
})

test('anything that is not a picture both agents read is refused, and nothing is written', async t => {
  const tmp = await folder(t)
  await assert.rejects(savePastedImages(tmp.dir, [{ data: PNG.toString('base64') }, { data: Buffer.from('<svg/>').toString('base64') }], at), /PNG、JPEG/)
  await assert.rejects(savePastedImages(tmp.dir, Array.from({ length: 13 }, () => ({ data: PNG.toString('base64') })), at), /12 张/)
  await assert.rejects(readdir(join(tmp.dir, 'attachments')), { code: 'ENOENT' })
  // A name cannot lead outside the folder.
  const [ref] = await savePastedImages(tmp.dir, [{ data: PNG.toString('base64'), name: '../../逃出.png' }], at)
  assert.equal(ref.path, join(tmp.dir, 'attachments', '逃出.png'))
})

test('images go only into the open project or a conversation folder', async t => {
  const root = await folder(t)
  const other = await folder(t)
  await mkdir(join(root.dir, 'a'))
  assert.equal(await agentDirectory(join(root.dir, 'a'), root.dir, []), join(root.dir, 'a'))
  assert.equal(await agentDirectory(other.dir, root.dir, [other.dir]), other.dir)
  await assert.rejects(agentDirectory(other.dir, root.dir, []), /工作目录无效/)
  await assert.rejects(agentDirectory(root.dir, null, []), /工作目录无效/)
})

test('a paste attaches pictures only when they are what was copied', () => {
  const file = (type: string) => ({ type }) as File
  const clip = (files: File[], text = '') => ({ files: files as unknown as FileList, getData: (kind: string) => kind === 'text/plain' ? text : '' })
  const none = () => '', finder = () => '/Users/me/a.png'
  assert.equal(clipboardImages(clip([], '一段文字'), none).length, 0)
  assert.equal(clipboardImages(clip([file('image/png')]), none).length, 1)
  assert.equal(clipboardImages(clip([file('image/png')], 'https://example.com/a.png'), none).length, 1)
  // Cells from a spreadsheet come with a picture of themselves; the words are what was meant.
  assert.equal(clipboardImages(clip([file('image/png')], '姓名\t年龄'), none).length, 0)
  assert.equal(clipboardImages(clip([file('image/png'), file('image/jpeg')], 'a.png\nb.jpg'), finder).length, 2)
  assert.equal(clipboardImages(clip([file('application/pdf')]), finder).length, 0)
})

test('removing a picture takes its mention out of the text', () => {
  const shot: AgentReference = { path: '/p/attachments/截图.png', name: '截图.png', kind: 'file' }
  const other: AgentReference = { path: '/p/a.md', name: 'a.md', kind: 'file' }
  const text = '看 ' + mention(shot) + ' 和 ' + mention(other) + ' 再对比 ' + mention(shot)
  assert.equal(withoutMention(text, [shot, other], shot.path), '看 和 ' + mention(other) + ' 再对比 ')
})
