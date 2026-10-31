import test from 'node:test'
import assert from 'node:assert/strict'
import { updatePreview } from '../src/renderer/src/ui/previewChanges.ts'
import { entryRevision, type Entry } from '../src/core/types.ts'

const a: Entry = { id: '1', path: '/photos/a.png', name: 'a.png', kind: 'file', fileType: 'image', size: 10, mtime: 1 }
const b: Entry = { ...a, id: '2', path: '/photos/b.png', name: 'b.png' }

test('preview follows atomic replacement and refreshes content at the same path', () => {
  const updated = { ...a, id: '3', size: 20 }
  const preview = updatePreview({ files: [a, b], index: 0 }, a, updated)!
  assert.equal(preview.files[preview.index], updated)
  assert.notEqual(entryRevision(a), entryRevision(updated))
  assert.notEqual(entryRevision(a), entryRevision({ ...a, size: 11 }))
})

test('sibling removal preserves the active file; active removal closes the preview', () => {
  const preview = { files: [a, b], index: 1 }
  assert.deepEqual(updatePreview(preview, a, null), { files: [b], index: 0 })
  assert.equal(updatePreview(preview, b, null), null)
})

test('directory rename updates descendant paths without including similarly named siblings', () => {
  const directory: Entry = { id: 'd', path: '/photos', name: 'photos', kind: 'dir', mtime: 1, size: 0 }
  const unrelated = { ...b, path: '/photos-other/b.png' }
  const preview = { files: [a, unrelated], index: 0 }
  const moved = updatePreview(preview, directory, { ...directory, path: '/archive', name: 'archive' })!
  assert.equal(moved.files[0].path, '/archive/a.png')
  assert.equal(moved.files[1], unrelated)
  assert.equal(updatePreview(preview, directory, { ...directory, mtime: 2 }), preview)
  assert.equal(updatePreview(preview, directory, null), null)
})
