import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ReplayTimeline,
  parseReplay,
  presentationDuration,
  sourceAt,
  validateSegments,
  verifyResources,
} from '../src/core/operations.ts'
import { RecordingService } from '../src/main/recording/service.ts'
import { ReplaySource } from '../src/renderer/src/sources/replaySource.ts'
import { CASES } from '../website/src/cases.ts'
import { markers, originalTiming, sequenceAt } from '../website/src/player/playback.ts'
import { formatTime } from '../website/src/player/format.ts'
import { withConversationPacing } from '../website/src/player/conversationPacing.ts'

for (const item of CASES) {
  test('gallery agrees with package and preserves seek boundaries / ' + item.cover, async () => {
    const bundle = parseReplay(
      JSON.parse(await readFile(new URL('../website/public/' + item.file, import.meta.url), 'utf8'))
    )
    assert.equal(bundle.id, item.id)
    const edit = withConversationPacing(bundle.operations, bundle.presentation.segments)
    validateSegments(edit, bundle.sourceDuration)
    assert.equal(formatTime(presentationDuration(edit)), item.duration)
    const chapterList = markers(bundle.operations, edit, bundle.presentation.segments)
    assert.ok(chapterList.length)
    const original = originalTiming(bundle.sourceDuration)
    assert.deepEqual(
      markers(bundle.operations, original, bundle.presentation.segments).map((c) => c.id),
      chapterList.map((c) => c.id)
    )
    for (const marker of chapterList) {
      const at = sourceAt(edit, marker.time)
      const index = sequenceAt(bundle.operations, at)
      const op = bundle.operations.find((o) => o.id === marker.id)
      if (op) assert.ok(op.sequence <= index, marker.title)
      assert.ok(index === bundle.operations.length || bundle.operations[index].at > at)
    }
    if (item.cover !== 'lighthouse') return
    await verifyResources(bundle.resources)
    const timeline = new ReplayTimeline(bundle)
    const end = timeline.atSequence(bundle.operations.length)
    assert.equal(end.messages.length, 0)
    const nodes = Object.values(end.nodes)
    const board = nodes.find((n) => n.name === '分镜.csv')!
    assert.equal(board.versionIds.length, 2)
    assert.equal(nodes.filter((n) => n.kind === 'file' && !n.deleted).length, 12)
    const source = new ReplaySource(end, bundle.resources, (id) => 'blob:' + id)
    const files = await source.list(end.rootId)
    assert.deepEqual(
      files.slice(0, 3).map((n) => n.name),
      ['工程', '画面', '声音']
    )
    assert.equal(files[1].childCount, 4)
    assert.ok((await source.readLayout(end.rootId)).document?.items['灯塔以北.mp4'])
    const changes: string[][] = []
    source.onDirectoryChange((e) => changes.push(e.paths))
    source.update({ ...end, camera: { ...end.camera, zoom: 2 } })
    assert.equal(changes.length, 0)
    const first = timeline.atSequence(end.versions[board.versionIds[0]].sequence)
    source.update(first)
    assert.ok(changes.at(-1)?.includes(end.rootId))
    assert.equal(
      (await source.list(end.rootId)).some((n) => n.name.endsWith('.mp4')),
      false
    )
    source.update(end)
    const csv = await source.readCsv(board.id)
    const images = await source.csvAttachments(
      board.id,
      csv.data.rows.map((row) => row.at(-1)!)
    )
    assert.equal(images.length, 4)
    assert.ok(images.every((i) => i.url?.startsWith('blob:')))
    assert.equal(
      bundle.resources[
        end.versions[end.nodes[bundle.presentation.featuredNodeIds![0]].versionIds[0]].resourceId
      ].mime,
      'video/mp4'
    )
  })
}

test('original clock covers all 24 hours with valid segment lengths', () => {
  for (const duration of [0, 1.6, 3600000, 3600000.5, 86400000]) {
    const clock = originalTiming(duration)
    validateSegments(clock, duration)
    assert.equal(sourceAt(clock, duration), duration)
  }
})

test('stopping immediately after a render captures the actual MP4 even before the polling interval', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'canvas-stop-render-'))
  const recording = new RecordingService(join(dir, '.output'))
  t.after(async () => {
    await recording.flush()
    await rm(dir, { recursive: true, force: true })
  })
  await recording.start(dir)
  const clip = await readFile(new URL('../website/demo-assets/color-sample.mp4', import.meta.url))
  await writeFile(join(dir, 'final.mp4'), clip)
  const { path, status } = await recording.stop()
  assert.deepEqual(status.warnings, [])
  const saved = parseReplay(JSON.parse(await readFile(path, 'utf8')))
  const file = Object.values(saved.resources).find((r) => r.mime === 'video/mp4')
  assert.ok(file)
  assert.deepEqual(Buffer.from(file.data, 'base64'), clip)
})
