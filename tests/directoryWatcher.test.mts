import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rename, unlink, rm } from 'node:fs/promises'
import { watch } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { DirectoryWatcher } from '../src/main/directoryWatcher.ts'
import type { DirectoryChange } from '../src/core/types.ts'

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 6000
  while (!predicate() && Date.now() < deadline) await delay(25)
  assert.ok(predicate(), 'expected a filesystem notification')
}

test('detects create, overwrite, atomic replacement, rename and delete', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cfb-watch-'))
  const events: DirectoryChange[] = []
  const watcher = new DirectoryWatcher(root, event => events.push(event))
  t.after(async () => { watcher.dispose(); await rm(root, { recursive: true, force: true }) })
  await watcher.setDirectories([root])
  const file = join(root, 'sample.txt'), moved = join(root, 'renamed.txt')
  const operations = [
    () => writeFile(file, 'first'),
    () => writeFile(file, 'updated contents'),
    async () => { const temp = join(root, '.save.tmp'); await writeFile(temp, 'atomic'); await rename(temp, file) },
    () => rename(file, moved),
    () => unlink(moved),
  ]
  for (const operation of operations) {
    await delay(250) // Drain duplicate native events from the previous operation.
    events.length = 0
    await operation()
    await until(() => events.some(event => event.root === root && event.paths.includes(root)))
  }
})

test('releases subscriptions, excludes paths outside the root and drops old-root events', async t => {
  const base = await mkdtemp(join(tmpdir(), 'cfb-scope-'))
  const first = join(base, 'first'), second = join(base, 'second'), child = join(first, 'child')
  await mkdir(child, { recursive: true }); await mkdir(second)
  const events: DirectoryChange[] = []
  const watcher = new DirectoryWatcher(first, event => events.push(event))
  t.after(async () => { watcher.dispose(); await rm(base, { recursive: true, force: true }) })
  await watcher.setDirectories([child, second])
  await writeFile(join(second, 'outside.txt'), 'outside')
  await delay(350)
  // macOS may deliver a coalesced notification from creating `child` before
  // subscription. No event may expose or subscribe to the outside directory.
  assert.ok(events.every(event => event.root === first && event.paths.every(path => path === child)))
  events.length = 0
  await watcher.setDirectories([])
  await writeFile(join(child, 'released.txt'), 'released')
  await delay(350)
  assert.deepEqual(events, [])
  await watcher.setDirectories([child])
  await writeFile(join(child, 'pending.txt'), 'pending')
  watcher.reset(second)
  await watcher.setDirectories([second])
  await writeFile(join(second, 'current.txt'), 'current')
  await until(() => events.some(event => event.root === second))
  assert.ok(events.every(event => event.root === second))
  watcher.dispose(); events.length = 0
  await writeFile(join(second, 'disposed.txt'), 'disposed')
  await delay(350)
  assert.deepEqual(events, [])
})

test('reattaches when the root directory is replaced and keeps watching its new inode', async t => {
  const base = await mkdtemp(join(tmpdir(), 'cfb-replace-')), root = join(base, 'root')
  await mkdir(root)
  const events: DirectoryChange[] = []
  const watcher = new DirectoryWatcher(root, event => events.push(event))
  t.after(async () => { watcher.dispose(); await rm(base, { recursive: true, force: true }) })
  await watcher.setDirectories([root])
  await rename(root, join(base, 'old')); await mkdir(root)
  await delay(2500) // Allow the inode recovery check to reattach.
  events.length = 0
  await writeFile(join(root, 'new-inode.txt'), 'new')
  await until(() => events.some(event => event.paths.includes(root)))
})

test('batches a burst of writes without delaying indefinitely', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cfb-batch-'))
  const events: DirectoryChange[] = []
  const watcher = new DirectoryWatcher(root, event => events.push(event))
  t.after(async () => { watcher.dispose(); await rm(root, { recursive: true, force: true }) })
  await watcher.setDirectories([root])
  for (let i = 0; i < 12; i++) {
    await writeFile(join(root, `item-${i}.txt`), 'content')
    await delay(30)
  }
  await until(() => events.length > 0)
  assert.ok(events.length < 12)
  assert.ok(events.every(event => event.paths.length === 1 && event.paths[0] === root))
})

test('periodic directory stat catches a file added without any native event', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cfb-missed-'))
  const events: DirectoryChange[] = []
  const watcher = new DirectoryWatcher(root, event => events.push(event),
    path => watch(path, { persistent: false }, () => {}))
  t.after(async () => { watcher.dispose(); await rm(root, { recursive: true, force: true }) })
  await watcher.setDirectories([root])
  await delay(30)
  await writeFile(join(root, 'first.txt'), 'new')
  await until(() => events.length > 0)
  assert.deepEqual(events, [{ root, paths: [root] }])
  await watcher.setDirectories([root])
  await delay(250)
  assert.equal(events.length, 1)
})
