import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { characters } from '../scripts/build-website-font.mjs'
import type { ReplayCase } from '../website/src/cases.ts'

const site = new URL('../website/', import.meta.url)

test('the heading font has every character the pages use', async () => {
  const cut = new Set(await readFile(new URL('src/site/zhuque-fangsong.txt', site), 'utf8'))
  const missing = [...characters()].filter(c => !cut.has(c))
  assert.deepEqual(missing, [], 'run scripts/build-website-font.mjs again')
})

test('the live build names the replays that only the live site has', async () => {
  const cases: ReplayCase[] = JSON.parse(await readFile(new URL('live-cases.json', site), 'utf8'))
  // The home page offers this film and its replay at the end of the story it tells.
  assert.ok(cases.some(c => c.cover === 'film-lofoten' && c.filmFile))
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length)
  for (const item of cases) {
    // Shared links carry the id, and the files keep the names they were uploaded with.
    assert.match(item.id, /^recording-[0-9a-f-]{36}$/)
    assert.match(item.file, /^film-[a-z0-9-]+\.canvas-replay\.json$/)
    assert.match(item.filmFile!, /^replay-media\/[a-f0-9]{64}\.mp4$/)
    for (const image of Object.values(item.chapterImages ?? {})) assert.match(image, /^covers\/shot-[a-f0-9]{24}\.jpg$/)
  }
})
