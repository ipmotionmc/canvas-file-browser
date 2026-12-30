import test from 'node:test'
import assert from 'node:assert/strict'
import { mediaPrice } from '../src/core/mediaPrice.ts'
import { projectSeeds, seedCard, seedSchema, seedWork } from '../src/core/seed.ts'
import type { Entry } from '../src/core/types.ts'

const prices = { 'nano-banana-2': { '2K': 50 }, 'seedance-2.0': { '720p': 80, '1080p': 160 }, 'seed-audio-1.5': { text: 150, video: 900 } }
test('a picture has one price, a video goes by the second, and sound is known once it is made', () => {
  assert.deepEqual(mediaPrice(prices, 'image', { model: 'nano-banana-2', size: '2K' }), { rate: 50, per: 'picture', total: 50 })
  assert.deepEqual(mediaPrice(prices, 'video', { model: 'seedance-2.0', size: '720p', seconds: 14 }), { rate: 80, per: 'second', total: 1120 })
  assert.deepEqual(mediaPrice(prices, 'video', { model: 'seedance-2.0', size: '720p', seconds: -1 }), { rate: 80, per: 'second' })
  assert.deepEqual(mediaPrice(prices, 'audio', { model: 'seed-audio-1.5', size: 'video' }), { rate: 900, per: 'minute' })
})
test('no price is made up', () => {
  assert.equal(mediaPrice(undefined, 'image', { model: 'nano-banana-2', size: '2K' }), undefined)
  assert.equal(mediaPrice(prices, 'image', { model: 'nano-banana-2', size: '4K' }), undefined)
  assert.equal(mediaPrice(prices, 'video', { model: 'constructor', size: 'name' }), undefined)
})
test('a result knows what its price depends on', () => {
  const seed = seedSchema.parse({ format: 'canvas-file-browser/media-seed', version: 1, seedId: 'ec72f191-dbf7-4828-9ce6-24d7141899bb', prompt: '海边', references: [], kind: 'video', model: 'seedance-2.0',
    parameters: { aspectRatio: '16:9', resolution: '720p', mode: 'text', durationSeconds: 14, generateAudio: true }, outputName: 'a.mp4' })
  const work = { model: 'seedance-2.0', size: '720p', seconds: 14 }
  assert.deepEqual(seedWork(seed), work)
  const file = (name: string, more: object) => ({ id: name, path: '/p/' + name, name, kind: 'file', size: 1, mtime: 1, ...more }) as Entry
  const [result] = projectSeeds([file('a.seed.json', { seed: { ...seedCard(seed), result: 'a.mp4' } }), file('a.mp4', { fileType: 'video' })])
  assert.deepEqual(result.seedSlot!.work, work)
})
