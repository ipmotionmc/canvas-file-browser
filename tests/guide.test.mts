import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sampleFiles } from '../src/core/guide.ts'
import { restore } from '../src/main/agents/projectSessions.ts'
import { sampleProject } from '../src/main/sample.ts'
import { placeCard } from '../src/renderer/src/guide/place.ts'

const media = join(import.meta.dirname, '../src/sample')

test('the sample is complete in every language, and its table and conversation name files that are there', () => {
  for (const locale of ['zh-CN', 'en', 'zh-TW'] as const) {
    const { media: files, text, session } = sampleFiles(locale, 1_800_000_000_000, randomUUID)
    for (const file of files) assert.ok(existsSync(join(media, file.from)), file.from)
    const there = new Set([...files, ...text].map(f => f.path))
    assert.equal(there.size, files.length + text.length)
    for (const row of text[1].text.trim().split('\n').slice(1)) assert.ok(there.has(row.match(/,([^,]+),\d+,[^,]+$/)![1]), row)
    for (const [, path] of session.messages.map(m => m.text).join('\n').matchAll(/\]\(([^)]+)\)/g)) assert.ok(there.has(decodeURI(path)), path)
    for (const change of session.changes) assert.ok(there.has(change.path), change.path)
    assert.doesNotMatch(JSON.stringify([text, session]), /\{\w+\}|undefined/)
    // The application reads it like any other conversation.
    assert.equal(restore('/projects/sample', session).messages.length, session.messages.length)
  }
})

test('the sample is made once, beside whatever has its name already', async t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-sample-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  mkdirSync(join(home, '唐伯虎示例')); writeFileSync(join(home, '唐伯虎示例', 'mine.txt'), 'mine')
  const path = await sampleProject(media, home, 'zh-CN')
  assert.equal(path, join(home, '唐伯虎示例 2'))
  writeFileSync(join(path, '剧本.md'), 'changed'); rmSync(join(path, '成片'), { recursive: true })
  assert.equal(await sampleProject(media, home, 'zh-CN'), path)
  assert.equal(readFileSync(join(path, '剧本.md'), 'utf8'), 'changed'); assert.ok(!existsSync(join(path, '成片')))
  assert.deepEqual(readdirSync(home).sort(), ['唐伯虎示例', '唐伯虎示例 2'])
  await assert.rejects(sampleProject(join(home, 'nowhere'), home, 'en'))
  assert.deepEqual(readdirSync(home).sort(), ['唐伯虎示例', '唐伯虎示例 2'], 'nothing half made is left')
})

test('the card stands beside what it explains, inside what fills the window, and always on screen', () => {
  const card = { width: 372, height: 200 }, view = { width: 1400, height: 900 }
  assert.deepEqual(placeCard({ left: 6, top: 280, width: 190, height: 42 }, card, view, ['right']), { left: 212, top: 201, side: 'right' })
  assert.equal(placeCard({ left: 6, top: 850, width: 110, height: 40 }, card, view, ['right']).top, 686)
  assert.equal(placeCard({ left: 630, top: 50, width: 660, height: 840 }, card, view, ['inside']).side, 'inside')
  assert.equal(placeCard({ left: 1150, top: 100, width: 240, height: 400 }, card, view, ['right', 'left']).side, 'left')
  assert.deepEqual(placeCard(null, card, view, ['right']), { left: 514, top: 350, side: null })
  for (const size of [{ width: 640, height: 480 }, { width: 400, height: 260 }]) {
    const { left, top } = placeCard({ left: 0, top: 0, width: size.width, height: size.height }, card, size, ['right'])
    assert.ok(left >= 14 && top >= 14 && left + card.width <= size.width && top + card.height <= size.height)
  }
})
