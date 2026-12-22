import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canCompose, seedInputs, inputMentions } from '../src/core/seedSelection.ts'
import { promptReferences, referenceName } from '../src/core/seed.ts'
import type { Entry } from '../src/core/types.ts'

function file(path: string, fileType: Entry['fileType'] = 'image'): Entry {
  return { id: path, kind: 'file', fileType, path, name: path.split('/').at(-1)!, mtime: 0, size: 0 }
}

test('multi-selection keeps input order, resolves duplicate filenames, and preserves spaces', () => {
  const files = [file('/root/A/晚 霞.png'), file('/root/B/晚 霞.png')]
  const inputs = seedInputs('/root', files)
  const refs = inputs.map((i) => i.ref)
  assert.equal(referenceName(refs, 1), 'B/晚 霞.png')
  assert.equal(inputMentions(inputs), '@「A/晚 霞.png」 @「B/晚 霞.png」 ')
  assert.deepEqual(
    promptReferences(inputMentions(inputs), refs).map((m) => m.index),
    [0, 1]
  )
  const windows = seedInputs('C:\\studio', [file('C:\\studio\\assets\\a.png')])
  assert.equal(windows[0].ref.path, 'assets/a.png')
  const odd = seedInputs('/root', [file('/root/图」.jpg')])
  assert.equal(inputMentions(odd), '')
  assert.equal(odd[0].ref.path, '图」.jpg')
})

test('selection actions respect per-kind limits and never discard an incompatible input', () => {
  const photos = Array.from({ length: 10 }, (_, i) => file('/' + i + '.jpg'))
  const clips = Array.from({ length: 4 }, (_, i) => file('/' + i + '.mp4', 'video'))
  const sounds = Array.from({ length: 4 }, (_, i) => file('/' + i + '.wav', 'audio'))
  const many = Array.from({ length: 15 }, (_, i) => file('/many' + i + '.jpg'))
  assert.ok(canCompose('image', many.slice(0, 14)))
  assert.ok(!canCompose('image', many))
  assert.ok(!canCompose('image', [photos[0], clips[0]]))
  assert.ok(!canCompose('image', [photos[0], file('photo.gif')]))
  assert.ok(!canCompose('video', sounds.slice(0, 2)))
  assert.ok(!canCompose('video', photos))
  assert.ok(!canCompose('video', clips))
  assert.ok(!canCompose('video', [photos[0], ...sounds]))
  assert.ok(canCompose('video', [...photos.slice(0, 9), ...clips.slice(0, 3), ...sounds.slice(0, 3)]))
})
