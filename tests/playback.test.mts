import test from 'node:test'
import assert from 'node:assert/strict'
import { clock, readSound, savedPosition, savePosition, saveSound } from '../src/renderer/src/ui/playback.ts'

function memoryStorage() {
  const items = new Map<string, string>()
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), items }
}

test('a video resumes where it stopped, and only the same file does', () => {
  const storage = memoryStorage()
  savePosition(storage, '/p/a.mp4', 83.456, 300)
  assert.equal(savedPosition(storage, '/p/a.mp4', 300), 83.46)
  // A file replaced by one of another length starts over.
  assert.equal(savedPosition(storage, '/p/a.mp4', 120), 0)
  assert.equal(savedPosition(storage, '/p/b.mp4', 300), 0)
})

test('stopping near either end leaves nothing to resume', () => {
  const storage = memoryStorage()
  savePosition(storage, '/p/a.mp4', 50, 300)
  savePosition(storage, '/p/a.mp4', 299.5, 300)
  assert.equal(savedPosition(storage, '/p/a.mp4', 300), 0)
  savePosition(storage, '/p/a.mp4', 1, 300)
  assert.equal(savedPosition(storage, '/p/a.mp4', 300), 0)
  // Nothing is written for a clip that was never moved into.
  const fresh = memoryStorage()
  savePosition(fresh, '/p/c.mp4', 0.5, 5)
  assert.equal(fresh.items.size, 0)
})

test('the oldest places are dropped past 200 files', () => {
  const storage = memoryStorage()
  for (let i = 0; i < 205; i++) savePosition(storage, '/p/' + i + '.mp4', 10, 60, i)
  const kept = JSON.parse(storage.items.get('video-positions-v1')!)
  assert.equal(Object.keys(kept).length, 200)
  assert.equal(savedPosition(storage, '/p/0.mp4', 60), 0)
  assert.equal(savedPosition(storage, '/p/204.mp4', 60), 10)
})

test('damaged storage reads as nothing saved', () => {
  const storage = memoryStorage()
  storage.setItem('video-positions-v1', '{"/p/a.mp4":{"t":"x"}}')
  assert.equal(savedPosition(storage, '/p/a.mp4', 300), 0)
  storage.setItem('video-sound-v1', 'not json')
  assert.deepEqual(readSound(storage), { volume: 1, muted: false })
})

test('volume and mute are kept between videos', () => {
  const storage = memoryStorage()
  saveSound(storage, { volume: 0.4, muted: true })
  assert.deepEqual(readSound(storage), { volume: 0.4, muted: true })
  storage.setItem('video-sound-v1', '{"volume":7}')
  assert.deepEqual(readSound(storage), { volume: 1, muted: false })
})

test('times read as m:ss, and h:mm:ss past an hour', () => {
  assert.equal(clock(5.9), '0:05')
  assert.equal(clock(125), '2:05')
  assert.equal(clock(3725), '1:02:05')
  assert.equal(clock(NaN), '–:––')
})
