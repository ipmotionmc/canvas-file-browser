import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseReplay, verifyResources, resourceBytes } from '../src/core/operations.ts'
import { mediaPath, MAX_MEDIA_FILE_BYTES } from '../src/core/replay/limits.ts'
import { ProjectHistoryService } from '../src/main/recording/history.ts'
import { ReplayJournal } from '../src/main/recording/journal.ts'
import { RecordingService } from '../src/main/recording/service.ts'
import { exportFolder } from '../src/main/recording/export.ts'
import { verifyMedia } from '../src/main/recording/mediaStore.ts'

async function workspace(t: import('node:test').TestContext) {
  const base = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'replay-media-')))
  const root = join(base, 'project')
  await fs.mkdir(root)
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  return { base, root, dir: join(base, 'library') }
}
const media = Buffer.alloc(3 * 1024 ** 2, 7)

test('opening and new media share hashes across takes, cleanup retains only still referenced bytes', async (t) => {
  const { base, root, dir } = await workspace(t)
  const history = new ProjectHistoryService(new ReplayJournal(dir, 1))
  try {
    const clip = join(root, 'sample.mp4')
    const renamed = join(root, 'copy.mp4')
    const note = join(root, 'story.md')
    await fs.writeFile(clip, media)
    await fs.writeFile(renamed, media)
    await fs.writeFile(note, 'first')
    history.edit(root, [note])
    await history.flush(root, true)
    const first = await history.list(root)
    assert.ok(first.bytes > media.length && first.bytes < media.length + 4000)
    const take = await history.load(root, first.items[0].id)
    const asset = Object.values(take.resources).find((r) => r.encoding === 'external')!
    assert.equal(Object.keys(take.resources).length, 2)
    assert.throws(() => resourceBytes(asset))
    assert.equal(history.asset(base, take.id, asset.sha256), undefined)
    assert.equal(history.asset(root, 'other', asset.sha256), undefined)
    const path = history.asset(root, take.id, asset.sha256)!.path
    await fs.writeFile(clip, 'replacement')
    await fs.unlink(renamed)
    assert.deepEqual(await fs.readFile(path), media)
    await fs.writeFile(renamed, media)
    await fs.writeFile(note, 'next')
    history.edit(root, [note])
    await history.flush(root, true)
    assert.equal(history.asset(root, take.id, asset.sha256), undefined)
    assert.deepEqual(await fs.readFile(path), media)
    assert.equal((await history.list(root)).items.length, 1)
    await history.clear(root)
    assert.equal((await history.list(root)).bytes, 0)
    await assert.rejects(fs.stat(path), { code: 'ENOENT' })
    assert.deepEqual(await fs.readFile(renamed), media)
  } finally {
    await history.close()
  }
})

test('manual folder exports are portable, verified on resume and excluded from the inline JSON limit', async (t) => {
  const { root, base, dir } = await workspace(t)
  const file = join(root, 'voice.wav')
  await fs.writeFile(file, media)
  const recorder = new RecordingService(dir)
  await recorder.start(root)
  const { path } = await recorder.stop()
  const raw = JSON.parse(await fs.readFile(path, 'utf8'))
  assert.throws(() => parseReplay(raw), /文件夹/)
  const bundle = parseReplay(raw, { allowExternal: true })
  const asset = Object.values(bundle.resources)[0]
  assert.equal(asset.encoding, 'external')
  assert.ok(JSON.stringify(bundle).length < 4096)
  const dest = join(base, 'output')
  const exported = await exportFolder(bundle, dir, dest)
  await fs.rm(dir, { recursive: true })
  await fs.unlink(file)
  await verifyResources(bundle.resources, (r) => verifyMedia(dest, r))
  const copy = JSON.parse(await fs.readFile(exported, 'utf8'))
  const resumed = new RecordingService(join(base, 'resumed'))
  await resumed.resume(root, copy, undefined, dest)
  const result = await resumed.stop()
  const next = parseReplay(JSON.parse(await fs.readFile(result.path, 'utf8')), { allowExternal: true })
  assert.deepEqual(next.operations.slice(0, bundle.operations.length), bundle.operations)
  await verifyResources(next.resources, (r) => verifyMedia(join(base, 'resumed'), r))
  const detached = join(dest, mediaPath(asset))
  await fs.writeFile(detached, Buffer.alloc(media.length))
  await assert.rejects(new RecordingService(dir).resume(root, copy, undefined, dest), /校验/)
  await fs.unlink(detached)
  await fs.symlink(join(base, 'resumed', mediaPath(asset)), detached)
  await assert.rejects(new RecordingService(dir).resume(root, copy, undefined, dest), /缺失/)
  for (const mutation of [
    { data: 'https://not-allowed' },
    { mime: 'text/plain' },
    { size: MAX_MEDIA_FILE_BYTES + 1 },
    { sha256: '../bad' },
  ]) {
    const invalid = structuredClone(bundle)
    Object.assign(invalid.resources[asset.id], mutation)
    assert.throws(() => parseReplay(invalid, { allowExternal: true }))
  }
})

test('export stays at the open snapshot while the agent continues to write', async (t) => {
  const { root, base, dir } = await workspace(t)
  const history = new ProjectHistoryService(new ReplayJournal(dir))
  try {
    const clip = join(root, 'a.wav')
    await fs.writeFile(clip, media)
    history.edit(root, [clip])
    const item = (await history.list(root)).items[0]
    const seen = await history.load(root, item.id)
    const later = join(root, 'later.png')
    await fs.writeFile(later, Buffer.alloc(media.length, 42))
    history.edit(root, [later])
    await history.flush(root)
    assert.equal(Object.keys((await history.load(root, item.id)).resources).length, 2)
    const dest = join(base, 'export')
    const exported = await history.export(
      root,
      item.id,
      seen.operations.length,
      seen.presentation.segments,
      dest
    )
    const saved = JSON.parse(await fs.readFile(exported, 'utf8'))
    assert.deepEqual(saved.operations, seen.operations)
    assert.deepEqual(saved.resources, seen.resources)
    assert.equal((await fs.readdir(join(dest, 'replay-media'))).length, 1)
  } finally {
    await history.close()
  }
})

test('manual capture places a published video before its completion event without waiting for the encoder debounce', async (t) => {
  const { root, dir } = await workspace(t)
  const capture = new RecordingService(dir)
  await capture.start(root)
  const fact = { jobId: 'published', outputPath: 'clip.mp4', kind: 'video' as const, phase: 'rendering' }
  capture.observeGeneration(root, { ...fact, state: 'running' })
  await fs.writeFile(join(root, 'clip.mp4'), media)
  capture.observeGeneration(root, { ...fact, state: 'succeeded', phase: 'ready' })
  const { path } = await capture.stop()
  const bundle = parseReplay(JSON.parse(await fs.readFile(path, 'utf8')), { allowExternal: true })
  const write = bundle.operations.find((o) => o.type === 'fs.committed')
  const done = bundle.operations.find((o) => o.type === 'generation.updated' && o.data.state === 'succeeded')
  assert.ok(write && done && write.sequence < done.sequence)
})

test('M4A audio survives capture, validation and folder export in both storage modes', async (t) => {
  const { root, base, dir } = await workspace(t)
  await fs.writeFile(join(root, '对白.m4a'), media.subarray(0, 160))
  await fs.writeFile(join(root, '混音.M4A'), media)
  const recorder = new RecordingService(dir)
  await recorder.start(root)
  const { path } = await recorder.stop()
  const raw = JSON.parse(await fs.readFile(path, 'utf8'))
  const bundle = parseReplay(raw, { allowExternal: true })
  const audio = Object.values(bundle.resources).filter((r) => r.mime === 'audio/mp4')
  assert.deepEqual(audio.map((r) => r.encoding).sort(), ['base64', 'external'])
  const dest = join(base, 'output')
  await exportFolder(bundle, dir, dest)
  const detached = audio.find((r) => r.encoding === 'external')!
  assert.ok(mediaPath(detached).endsWith('.m4a'))
  await verifyResources(bundle.resources, (r) => verifyMedia(dest, r))
})
