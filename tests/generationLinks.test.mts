import test from 'node:test'
import assert from 'node:assert/strict'
import type { Entry } from '../src/core/types.ts'
import { GenerationLinks } from '../src/renderer/src/canvas/generationLinks.ts'
import { linkEnds } from '../src/renderer/src/canvas/seedCard.ts'

function hit(path: string, fileType: Entry['fileType'] = 'image') {
  const entry: Entry = { id: path, path, name: path.split('/').at(-1)!, kind: 'file', fileType, size: 4, mtime: 1 }
  return { node: { entry } }
}

/** Where files are, by their paths. */
const among = (...files: ReturnType<typeof hit>[]) => (path: string) => files.find(f => f.node.entry.path === path)

test('only archived inputs inputs are checked, once per listing, and replacement invalidates the link', async () => {
  const links = new GenerationLinks()
  const result = hit('/work/out.png')
  result.node.entry.generationRefs = [{ path: 'ref.png', kind: 'image', hash: 'original' }]
  const input = hit('/work/ref.png')
  const wrong = hit('/work/elsewhere/ref.png')
  let calls = 0
  const source = { mediaHash: async () => ++calls === 1 ? 'original' : 'changed' }
  const find = (...files: ReturnType<typeof hit>[]) => links.find(result.node.entry, among(result, ...files), '/work', source)
  assert.deepEqual(find(wrong), [])
  assert.equal(calls, 0)
  assert.deepEqual(find(input), [])
  assert.deepEqual(find(input), [])
  await Promise.resolve()
  assert.deepEqual(find(input), [input])
  assert.deepEqual(find(wrong), [])
  assert.equal(calls, 1)
  const replacement = hit('/work/ref.png')
  assert.deepEqual(find(replacement), [])
  await Promise.resolve()
  assert.deepEqual(find(replacement), [])
  assert.equal(calls, 2)
})

test('grouped inputs match by hash one at a time, images first, and every proven one is linked', async () => {
  const links = new GenerationLinks()
  const output = hit('/work/group/out.mp4', 'video').node.entry
  output.generationRefs = [
    { path: 'wind.wav', kind: 'audio', hash: 'wind' },
    { path: 'art/mist.png', kind: 'image', hash: 'mist' },
  ]
  const audio = hit('/work/group/wind.wav', 'audio')
  const image = hit('/work/group/mist.png')
  const calls: string[] = []
  const source = { mediaHash: async (path: string) => {
    calls.push(path)
    return path.endsWith('.png') ? 'mist' : 'wind'
  } }
  links.find(output, among(audio, image), '/work', source)
  await Promise.resolve()
  assert.deepEqual(calls, [image.node.entry.path])
  assert.deepEqual(links.find(output, among(audio, image), '/work', source), [image])
  await Promise.resolve()
  assert.deepEqual(links.find(output, among(audio, image), '/work', source), [image, audio])
  assert.deepEqual(links.find(output, among(audio), '/work', source), [audio])
})

test('late verification cannot connect another result or unreadable media', async () => {
  const links = new GenerationLinks()
  const ref = hit('/work/ref.png')
  const first = hit('/work/first.png').node.entry
  first.generationRefs = [{ path: 'ref.png', kind: 'image', hash: 'old' }]
  const second = hit('/work/second.png').node.entry
  second.generationRefs = [{ path: 'ref.png', kind: 'image', hash: 'new' }]
  const source = { mediaHash: async () => 'old' }
  links.find(first, among(ref), '/work', source)
  await Promise.resolve()
  assert.deepEqual(links.find(second, among(ref), '/work', source), [])
  assert.deepEqual(links.find(first, among(ref), '/work', source), [ref])
  const unreadable = hit('/work/ref.png')
  const failure = { mediaHash: async () => { throw Error('missing') } }
  links.find(first, among(unreadable), '/work', failure)
  await Promise.resolve()
  assert.deepEqual(links.find(first, among(unreadable), '/work', failure), [])
})

test('an input in a folder that was not opened is joined to the folder, once its content is known', async () => {
  const links = new GenerationLinks(), output = hit('/work/video/out.mp4', 'video').node.entry
  output.generationRefs = [{ path: 'art/a.png', kind: 'image', hash: 'a' }, { path: 'art/b.png', kind: 'image', hash: 'b' }, { path: 'video/gone.png', kind: 'image', hash: 'c' }]
  const folder = (path: string) => ({ node: { entry: { id: path, path, name: 'art', kind: 'dir' as const, size: 0, mtime: 1 } as Entry } })
  const art = folder('/work/art'), own = folder('/work/video'), read: string[] = []
  const at = (path: string) => path.startsWith('/work/art/') ? art : own
  const source = { mediaHash: async (path: string) => { read.push(path); return path.at(-5)! } }
  for (let n = 0; n < 4; n++) { links.find(output, at, '/work', source); await Promise.resolve() }
  assert.deepEqual(links.find(output, at, '/work', source), [art], 'one line, although two inputs are in there')
  assert.deepEqual(read, ['/work/art/a.png', '/work/art/b.png'], 'the folder of the result is open, so what it lacks is gone')
})
test('several links arrive apart from each other, in the order they come from', () => {
  const box = (sx: number, sy: number) => ({ sx, sy, sw: 10, sh: 10 }), card = box(100, 100)
  assert.deepEqual(linkEnds([box(0, 400)], card), [undefined], 'a single one keeps the middle')
  assert.deepEqual(linkEnds([box(0, 400), box(-9000, 0), box(300, 0), box(0, 200)], card), [.75, .25, undefined, .5])
  assert.deepEqual(linkEnds([box(105, 105)], card), [undefined])
})
