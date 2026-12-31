import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { axisTop, by, generations, percent, time, type UsageRow } from '../website/src/admin/stats.ts'

const row = (name: string, n: number, props: Record<string, string> = {}, value = 0): UsageRow => ({ name, os: 'mac', version: '0.1.14', props, n, value })

test('how a model did: its share of successes and the time they took', () => {
  const image = { kind: 'image', model: 'gpt-image-2' }
  const [first, second] = generations([row('generation_end', 6, { ...image, result: 'ok' }, 240), row('generation_end', 2, { ...image, result: 'failed' }, 500),
    row('generation_end', 1, { kind: 'video', model: 'seedance-2.0', result: 'failed' }), row('generation_start', 9, image)])
  assert.deepEqual(first, { ...image, n: 8, rate: '75%', seconds: 40 })
  assert.deepEqual([second.model, second.rate, time(second.seconds)], ['seedance-2.0', '0%', '—'])
  assert.deepEqual([time(40), time(200)], ['40 秒', '3.3 分钟'])
  assert.equal(percent({ of: 0, kept: 0 }), '—')
})

test('rows are added up, most first', () => {
  assert.deepEqual(by([row('a', 1), row('b', 5), row('a', 2)], r => r.name).map(({ name, n }) => [name, n]), [['b', 5], ['a', 3]])
})

test('an axis of whole things never shows a fraction', () => {
  for (const highest of [0, 1, 3, 4, 5, 9, 13, 57, 119, 310, 4021, 99999]) {
    const top = axisTop(highest)
    assert.ok(top >= highest && Number.isInteger(top / 4), highest + ' → ' + top)
  }
})

test('the admin page is not offered to search engines', async () => {
  assert.match(await readFile(new URL('../website/admin/index.html', import.meta.url), 'utf8'), /name="robots" content="noindex, nofollow"/)
})
