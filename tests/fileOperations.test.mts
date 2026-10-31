import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { FileOperations, type FileClipboard } from '../src/main/fileOperations.ts'
import { FILE_TEMPLATES } from '../src/core/fileTemplates.ts'
import { entryRevision } from '../src/core/types.ts'
import { statEntry, renameEntry } from '../src/main/localSource.ts'

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const base = await fs.mkdtemp(join(tmpdir(), 'canvas-file-ops-')), root = join(base, 'library'), outside = join(base, 'outside'), trash = join(base, 'trash')
  await Promise.all([root, outside, trash].map(dir => fs.mkdir(dir)))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  let currentRoot = root, contents: { paths: string[]; token: string | null } = { paths: [], token: null }
  const clipboard: FileClipboard = {
    async read() { return structuredClone(contents) },
    async write(paths, token) { contents = { paths, token } },
    async clear(token) { if (contents.token === token) contents = { paths: [], token: null } },
  }
  const deleted: string[] = []
  const ops = new FileOperations(() => currentRoot, clipboard, async path => {
    await fs.rename(path, join(trash, basename(path))); deleted.push(path)
  })
  return { base, root, outside, trash, clipboard, ops, deleted, changeRoot: (path: string) => { currentRoot = path } }
}

test('new native files have valid templates and concurrent creation never overwrites an existing name', async t => {
  const f = await fixture(t)
  for (const template of FILE_TEMPLATES) {
    const r = await f.ops.createFile(f.root, template.id)
    assert.ok(r.ok)
    assert.equal(await fs.readFile(r.path, 'utf8'), template.content)
  }
  const all = await Promise.all(Array.from({ length: 12 }, () => f.ops.createFile(f.root, 'text')))
  assert.ok(all.every(r => r.ok))
  assert.equal(new Set(all.map(r => r.ok && r.path)).size, 12)
  assert.deepEqual(JSON.parse(await fs.readFile(join(f.root, '未命名.json'), 'utf8')), {})
  assert.equal((await f.ops.createFile(f.root, 'unknown' as 'text')).ok, false)
  for (const name of ['../escape', '', '..', '.hidden', 'a/b']) assert.equal((await f.ops.createFolder(f.root, name)).ok, false)
})

test('copies native files and directories without merging collisions, preserving contents and layout files', async t => {
  const f = await fixture(t), src = join(f.root, 'shots'), dest = join(f.root, 'deliveries')
  await fs.mkdir(join(src, 'nested'), { recursive: true }); await fs.mkdir(dest)
  await fs.writeFile(join(src, 'nested', '分镜.csv'), 'id,shot\n1,日出\n')
  await fs.writeFile(join(src, 'layout.json'), '{"version":1}')
  assert.ok((await f.ops.copy(src, 'copy')).ok)
  for (const name of ['shots', 'shots 2']) {
    const pasted = await f.ops.paste(dest)
    assert.equal(pasted.failed.length, 0); assert.equal(basename(pasted.completed[0].path), name)
    assert.equal(await fs.readFile(join(dest, name, 'nested', '分镜.csv'), 'utf8'), 'id,shot\n1,日出\n')
    assert.equal(await fs.readFile(join(dest, name, 'layout.json'), 'utf8'), '{"version":1}')
  }
  assert.equal((await f.ops.paste(join(src, 'nested'))).completed.length, 0)
  assert.deepEqual(await fs.readdir(join(src, 'nested')), ['分镜.csv'])
  assert.equal((await f.ops.clipboardState()).count, 1, 'copy remains available for repeated paste')
  await f.ops.copy(join(src, 'nested', '分镜.csv'), 'copy')
  await f.ops.paste(join(src, 'nested'))
  assert.equal(await fs.readFile(join(src, 'nested', '分镜 2.csv'), 'utf8'), 'id,shot\n1,日出\n')
})

test('cut keeps the original until success, survives a failed paste and does not turn a later external copy into a move', async t => {
  const f = await fixture(t), path = join(f.root, 'a.txt'), dest = join(f.root, 'dest')
  await fs.writeFile(path, 'source'); await fs.mkdir(dest)
  assert.ok((await f.ops.copy(path, 'cut')).ok)
  assert.equal(await fs.readFile(path, 'utf8'), 'source')
  assert.equal((await f.ops.paste(f.root)).failed.length, 1)
  assert.deepEqual(await f.ops.clipboardState(), { count: 1, mode: 'cut' })
  await fs.writeFile(join(dest, 'a.txt'), 'existing')
  const pasted = await f.ops.paste(dest)
  assert.equal(pasted.mode, 'cut'); assert.equal(pasted.failed.length, 0)
  assert.equal(basename(pasted.completed[0].path), 'a 2.txt')
  assert.equal(await fs.readFile(join(dest, 'a.txt'), 'utf8'), 'existing')
  await assert.rejects(fs.stat(path))
  assert.equal((await f.ops.clipboardState()).count, 0)
  await f.ops.copy(join(dest, 'a.txt'), 'cut')
  await f.clipboard.write([join(dest, 'a.txt')], 'finder-copy')
  const external = await f.ops.paste(f.root)
  assert.equal(external.mode, 'copy')
  assert.equal(await fs.readFile(join(dest, 'a.txt'), 'utf8'), 'existing')
})

test('Finder-style multi-file paste reports partial failures and deduplicates parent/child selections', async t => {
  const f = await fixture(t), folder = join(f.outside, 'shots'), path = join(folder, 'x.txt')
  await fs.mkdir(folder); await fs.writeFile(path, 'outside')
  await f.clipboard.write([folder, path, folder, join(f.outside, 'missing.txt')], 'finder')
  const result = await f.ops.paste(f.root)
  assert.equal(result.completed.length, 1); assert.equal(result.failed.length, 1)
  assert.equal(await fs.readFile(join(f.root, 'shots', 'x.txt'), 'utf8'), 'outside')
  assert.equal(await fs.readFile(path, 'utf8'), 'outside')
})

test('root and symlink boundaries are protected; deletion uses trash and rejects changed undo targets', async t => {
  const f = await fixture(t), file = join(f.root, 'a.txt'), link = join(f.root, 'outside-link')
  await fs.writeFile(file, 'original'); await fs.symlink(f.outside, link)
  assert.equal((await f.ops.trash(f.root)).ok, false)
  assert.equal((await f.ops.createFile(link, 'text')).ok, false)
  assert.equal((await f.ops.createFolder(link)).ok, false)
  await fs.writeFile(join(f.outside, 'keep.txt'), 'keep')
  assert.equal((await f.ops.rename(join(link, 'keep.txt'), 'changed.txt')).ok, false)
  assert.equal((await f.ops.move(file, link)).ok, false)
  assert.equal((await f.ops.removeEmptyFolder(link)).ok, false)
  assert.equal(await fs.readFile(join(f.outside, 'keep.txt'), 'utf8'), 'keep')
  assert.equal((await f.ops.trash(f.outside)).ok, false)
  const revision = entryRevision((await statEntry(file))!)
  await fs.writeFile(file, 'edited after creation')
  assert.equal((await f.ops.trash(file, revision)).ok, false)
  assert.deepEqual(f.deleted, [])
  assert.ok((await f.ops.trash(file)).ok)
  assert.equal(await fs.readFile(join(f.trash, 'a.txt'), 'utf8'), 'edited after creation')
  assert.ok((await f.ops.trash(link)).ok)
  assert.ok((await fs.stat(f.outside)).isDirectory(), 'trashing a symlink never deletes its target')
})

test('rename refuses collisions and never escapes its parent', async t => {
  const f = await fixture(t), a = join(f.root, 'a.txt'), b = join(f.root, 'b.txt')
  await fs.writeFile(a, 'a'); await fs.writeFile(b, 'b')
  assert.equal((await renameEntry(a, 'b.txt')).ok, false)
  assert.equal((await renameEntry(a, '../outside.txt')).ok, false)
  assert.equal(await fs.readFile(b, 'utf8'), 'b')
  assert.ok((await renameEntry(a, '中文.txt')).ok)
})
