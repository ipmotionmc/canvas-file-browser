import test from 'node:test'
import assert from 'node:assert/strict'
import type { Entry } from '../src/core/types.ts'
import { GenerationLinks } from '../src/renderer/src/canvas/generationLinks.ts'

function hit(path: string, fileType: Entry['fileType'] = 'image') {
  const entry: Entry = { id: path, path, name: path.split('/').at(-1)!, kind: 'file', fileType, size: 4, mtime: 1 }
  return { node: { entry } }
}

test('only visible archived inputs are checked, once per listing, and replacement invalidates the link', async () => {
  const links = new GenerationLinks()
  const result = hit('/work/out.png')
  result.node.entry.generationRefs = [{ path: 'ref.png', kind: 'image', hash: 'original' }]
  const input = hit('/work/ref.png')
  const wrong = hit('/work/elsewhere/ref.png')
  let calls = 0
  const source = { mediaHash: async () => ++calls === 1 ? 'original' : 'changed' }
  const find = (...files: ReturnType<typeof hit>[]) => links.find(result.node.entry, [result, ...files], '/work', source)
  assert.equal(find(wrong), undefined)
  assert.equal(calls, 0)
  assert.equal(find(input), undefined)
  assert.equal(find(input), undefined)
  await Promise.resolve()
  assert.equal(find(input), input)
  assert.equal(find(wrong), undefined)
  assert.equal(calls, 1)
  const replacement = hit('/work/ref.png')
  assert.equal(find(replacement), undefined)
  await Promise.resolve()
  assert.equal(find(replacement), undefined)
  assert.equal(calls, 2)
})

test('one grouped input can match by hash, with visible images preferred over audio', async () => {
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
  links.find(output, [audio, image], '/work', source)
  await Promise.resolve()
  assert.equal(links.find(output, [audio, image], '/work', source), image)
  assert.deepEqual(calls, [image.node.entry.path])
  links.find(output, [audio], '/work', source)
  await Promise.resolve()
  assert.equal(links.find(output, [audio], '/work', source), audio)
})

test('late verification cannot connect another result or unreadable media', async () => {
  const links = new GenerationLinks()
  const ref = hit('/work/ref.png')
  const first = hit('/work/first.png').node.entry
  first.generationRefs = [{ path: 'ref.png', kind: 'image', hash: 'old' }]
  const second = hit('/work/second.png').node.entry
  second.generationRefs = [{ path: 'ref.png', kind: 'image', hash: 'new' }]
  const source = { mediaHash: async () => 'old' }
  links.find(first, [ref], '/work', source)
  await Promise.resolve()
  assert.equal(links.find(second, [ref], '/work', source), undefined)
  assert.equal(links.find(first, [ref], '/work', source), ref)
  const unreadable = hit('/work/ref.png')
  const failure = { mediaHash: async () => { throw Error('missing') } }
  links.find(first, [unreadable], '/work', failure)
  await Promise.resolve()
  assert.equal(links.find(first, [unreadable], '/work', failure), undefined)
})
