import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileTask } from '../src/main/fileTask.ts'
import { planCopy, copyPlanned, CopyCollision } from '../src/main/fileTransfer.ts'
import { FileOperations, type FileClipboard } from '../src/main/fileOperations.ts'
import { taskFinished, taskPercent, type FileTaskProgress } from '../src/core/fileTask.ts'

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root = await fs.mkdtemp(join(tmpdir(), 'canvas-task-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  let data = { paths: [] as string[], token: null as string | null }
  const clipboard: FileClipboard = {
    async read() { return data }, async write(paths, token) { data = { paths, token } },
    async clear() { data = { paths: [], token: null } },
  }
  return { root, clipboard, ops: new FileOperations(() => root, clipboard, path => fs.rm(path, { recursive: true })) }
}

test('recursive paste reports real totals, empty entries and final completion; links are not traversed', async t => {
  const { root, clipboard, ops } = await fixture(t)
  const src = join(root, 'source'), dest = join(root, 'dest')
  await fs.mkdir(src); await fs.mkdir(dest); await fs.mkdir(join(src, 'empty'))
  await fs.writeFile(join(src, 'script.sh'), 'echo hi\n', { mode: 0o755 })
  await fs.writeFile(join(src, 'empty.txt'), '')
  await fs.symlink('missing-target', join(src, 'dangling'))
  await clipboard.write([src], 'external')
  const events: FileTaskProgress[] = []
  const result = await ops.paste(dest, e => events.push(e))
  assert.equal(result.failed.length, 0)
  const end = events.at(-1)!
  assert.equal(end.phase, 'done'); assert.equal(end.completed, 1)
  assert.equal(end.itemsTotal, 5); assert.equal(end.itemsDone, 5)
  assert.equal(end.bytesTotal, 8); assert.equal(end.bytesDone, 8)
  assert.equal(taskPercent(end), 100)
  assert.equal(events[0].phase, 'preparing')
  assert.ok(events.some(e => e.phase === 'running'))
  assert.ok(events.some(e => e.phase === 'finishing'))
  assert.equal(new Set(events.map(e => e.id)).size, 1)
  assert.ok(events.filter(e => !taskFinished(e)).every(e => taskPercent(e) !== 100))
  assert.equal(await fs.readlink(join(dest, 'source', 'dangling')), 'missing-target')
  assert.equal((await fs.stat(join(dest, 'source', 'script.sh'))).mode & 0o777, 0o755)
  assert.deepEqual(await fs.readdir(join(dest, 'source', 'empty')), [])
})

test('large-file fallback advances by actual written chunks and preserves exact contents', async t => {
  const { root } = await fixture(t), src = join(root, 'large.bin'), dest = join(root, 'copied.bin')
  const bytes = Buffer.alloc(9 * 1024 * 1024 + 317, 0xa7)
  await fs.writeFile(src, bytes)
  const steps: number[] = []
  class RecordingTask extends FileTask {
    override advance(bytes = 0, items = 0) { super.advance(bytes, items); if (bytes) steps.push(this.state.bytesDone) }
  }
  const task = new RecordingTask('copy', root)
  const plan = await planCopy(src, task)
  task.update({ phase: 'running' })
  await copyPlanned(plan, dest, task, false)
  assert.ok(steps.length >= 10)
  assert.ok(steps[0] < bytes.length)
  assert.ok(steps.every((value, i) => !i || value > steps[i - 1]))
  assert.equal(steps.at(-1), bytes.length)
  assert.equal(task.state.itemsDone, 1)
  assert.equal(taskPercent(task.state), 99, 'metadata/finalization must finish before 100%')
  assert.deepEqual(await fs.readFile(dest), bytes)
})

test('read-only source files remain readable and retain permissions after copying', async t => {
  const { root, ops, clipboard } = await fixture(t), file = join(root, 'read-only.txt'), dest = join(root, 'dest')
  await fs.mkdir(dest)
  await fs.writeFile(file, 'read only', { mode: 0o444 })
  await clipboard.write([file], 'external')
  const result = await ops.paste(dest)
  assert.equal(result.failed.length, 0)
  assert.equal(await fs.readFile(join(dest, 'read-only.txt'), 'utf8'), 'read only')
  assert.equal((await fs.stat(join(dest, 'read-only.txt'))).mode & 0o777, 0o444)
})

test('unsupported cloning falls back to measured copy and never overwrites a competing destination', async t => {
  const { root } = await fixture(t), file = join(root, 'large.bin'), dest = join(root, 'copied.bin')
  await fs.writeFile(file, Buffer.alloc(8 * 1024 * 1024, 0x35), { mode: 0o444 })
  let competing: string | null = null
  t.mock.method(fs, 'copyFile', async () => {
    if (competing) await fs.writeFile(competing, 'another operation', { flag: 'wx' })
    throw Object.assign(new Error('no clone'), { code: 'ENOTSUP' })
  })
  const task = new FileTask('copy', root), plan = await planCopy(file, task)
  await copyPlanned(plan, dest, task)
  assert.equal(task.state.bytesDone, 8 * 1024 * 1024)
  assert.deepEqual(await fs.readFile(dest), await fs.readFile(file))
  assert.equal((await fs.stat(dest)).mode & 0o777, 0o444)
  const other = join(root, 'competing.bin')
  competing = other
  await assert.rejects(copyPlanned(plan, other, task), e => e instanceof CopyCollision)
  assert.equal(await fs.readFile(other, 'utf8'), 'another operation')
})

test('failed transfer removes its partial tree but never deletes a pre-existing collision', async t => {
  const { root } = await fixture(t), src = join(root, 'source'), dest = join(root, 'dest')
  await fs.mkdir(src)
  await fs.writeFile(join(src, 'a.txt'), 'keep')
  await fs.writeFile(join(src, 'z.txt'), 'disappears')
  const task = new FileTask('copy', root), plan = await planCopy(src, task)
  await fs.unlink(join(src, 'z.txt'))
  await assert.rejects(copyPlanned(plan, dest, task))
  await assert.rejects(fs.lstat(dest))
  assert.equal(await fs.readFile(join(src, 'a.txt'), 'utf8'), 'keep')
  await fs.mkdir(dest); await fs.writeFile(join(dest, 'existing.txt'), 'original')
  await assert.rejects(copyPlanned(plan, dest, task), e => e instanceof CopyCollision && e.destination === dest)
  assert.equal(await fs.readFile(join(dest, 'existing.txt'), 'utf8'), 'original')
})

test('partial failures and invalid requests always emit a terminal result without false 100%', async t => {
  const { root, ops, clipboard } = await fixture(t), file = join(root, 'one.txt'), dest = join(root, 'dest')
  await fs.writeFile(file, 'hello'); await fs.mkdir(dest)
  await clipboard.write([file, join(root, 'missing')], 'external')
  const events: FileTaskProgress[] = []
  const result = await ops.paste(dest, e => events.push(e))
  assert.equal(result.completed.length, 1); assert.equal(result.failed.length, 1)
  assert.equal(events.at(-1)!.phase, 'partial')
  assert.equal(events.at(-1)!.bytesTotal, 5)
  assert.notEqual(taskPercent(events.at(-1)!), 100)
  const failed: FileTaskProgress[] = []
  await ops.paste(join(root, 'missing-dest'), e => failed.push(e))
  assert.equal(failed.at(-1)!.phase, 'failed'); assert.ok(failed.at(-1)!.error)
  assert.equal(failed.at(-1)!.id === events.at(-1)!.id, false)
})

test('same-disk moves stay atomic and do not scan descendants; disconnected progress observers are harmless', async t => {
  const { root, ops, clipboard } = await fixture(t), src = join(root, 'folder'), dest = join(root, 'dest')
  await fs.mkdir(src); await fs.mkdir(dest); await fs.writeFile(join(src, 'a.txt'), 'data')
  await ops.copy(src, 'cut')
  const events: FileTaskProgress[] = []
  const result = await ops.paste(dest, e => events.push(e))
  assert.equal(result.mode, 'cut'); assert.equal(result.completed.length, 1)
  assert.equal(events.at(-1)!.kind, 'move'); assert.equal(events.at(-1)!.itemsTotal, 1)
  await assert.rejects(fs.lstat(src))
  await clipboard.write([join(dest, 'folder', 'a.txt')], 'copy')
  assert.equal((await ops.paste(root, () => { throw new Error('window closed') })).completed.length, 1)
})

test('cross-disk move uses measured copy and deletes the source only after success', async t => {
  const { root, ops } = await fixture(t), src = join(root, 'folder'), dest = join(root, 'dest')
  await fs.mkdir(src); await fs.mkdir(dest); await fs.writeFile(join(src, 'a.txt'), 'cross disk')
  const rename = fs.rename
  t.mock.method(fs, 'rename', async (from, to) => {
    if (from === src) throw Object.assign(new Error('cross device'), { code: 'EXDEV' })
    return rename(from, to)
  })
  const events: FileTaskProgress[] = []
  const result = await ops.move(src, dest, undefined, e => events.push(e))
  assert.ok(result.ok)
  await assert.rejects(fs.lstat(src))
  assert.equal(await fs.readFile(join(dest, 'folder', 'a.txt'), 'utf8'), 'cross disk')
  const end = events.at(-1)!
  assert.equal(end.phase, 'done'); assert.equal(end.bytesDone, 10); assert.equal(end.itemsDone, 2)
  assert.equal(end.itemsTotal, 2)
})

test('trash keeps an indeterminate task until the system operation finishes and prevents overlapping disk operations', async t => {
  const { root, clipboard } = await fixture(t), file = join(root, 'one.txt')
  await fs.writeFile(file, 'keep')
  let release!: () => void, started!: () => void
  const ready = new Promise<void>(resolve => { started = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  const ops = new FileOperations(() => root, clipboard, async () => { started(); await gate })
  const events: FileTaskProgress[] = []
  const pending = ops.trash(file, undefined, e => events.push(e))
  await ready
  assert.equal(events.at(-1)!.phase, 'finishing')
  assert.equal(taskPercent(events.at(-1)!), null)
  assert.equal((await ops.paste(root)).failed.length, 1)
  release()
  assert.ok((await pending).ok)
  assert.equal(events.at(-1)!.phase, 'done')
})

test('cross-disk move preserves newly added source files and rolls back its copy if the tree changes', async t => {
  const { root, ops } = await fixture(t), src = join(root, 'source'), dest = join(root, 'dest')
  await fs.mkdir(src); await fs.mkdir(dest); await fs.writeFile(join(src, 'a.txt'), 'original')
  const rename = fs.rename, copy = fs.copyFile
  t.mock.method(fs, 'rename', async (from, to) => {
    if (from === src) throw Object.assign(new Error('cross device'), { code: 'EXDEV' })
    return rename(from, to)
  })
  t.mock.method(fs, 'copyFile', async (from, to, flags) => {
    await copy(from, to, flags)
    if (from === join(src, 'a.txt')) await fs.writeFile(join(src, 'new.txt'), 'keep new file')
  })
  const events: FileTaskProgress[] = []
  const result = await ops.move(src, dest, undefined, e => events.push(e))
  assert.equal(result.ok, false)
  assert.equal(events.at(-1)!.phase, 'failed')
  assert.equal(await fs.readFile(join(src, 'new.txt'), 'utf8'), 'keep new file')
  assert.equal(await fs.readFile(join(src, 'a.txt'), 'utf8'), 'original')
  assert.deepEqual(await fs.readdir(dest), [])
})
