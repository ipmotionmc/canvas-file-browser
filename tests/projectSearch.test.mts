import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SearchIndex, type SearchSource } from '../src/core/searchIndex.ts'
import type { SearchOptions, SearchRequest, SearchHit } from '../src/core/projectSearch.ts'
import { localSearch } from '../src/main/projectSearch.ts'
import { Storage, openStore } from '../services/workspace/storage.ts'
import { CLOUD_ROOT } from '../src/core/cloud.ts'
import { seedFormat, type Seed } from '../src/core/seed.ts'
import { MediaService } from '../src/main/media/service.ts'
import { saveSeed } from '../src/main/media/seeds.ts'

const seed: Seed = {
  format: seedFormat,
  version: 1,
  kind: 'image',
  model: 'nano-banana-2',
  seedId: crypto.randomUUID(),
  prompt: '晴天'.repeat(90) + '雪山落日',
  references: [{ path: 'ref.png', kind: 'image', purpose: '色调' }],
  outputName: 'mountain.png',
  parameters: { imageSize: '2K', aspectRatio: '16:9' },
}
const defaults: SearchOptions = {
  path: CLOUD_ROOT,
  query: '雪山',
  field: 'all',
  kind: 'all',
  state: 'all',
  hidden: ['dist'],
}
async function all(index: SearchIndex, source: SearchSource, opts: Partial<SearchOptions>, owner = 'a') {
  const hits: SearchHit[] = []
  let request: SearchRequest = { ...defaults, ...opts }
  while (true) {
    const page = await index.page(owner, request, source)
    hits.push(...page.hits)
    if (!page.cursor) return hits
    request = { cursor: page.cursor }
  }
}
test('desktop: full prompt, renamed output and nested table search never read media or follow links', async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'canvas-search-')))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'project')
  await fs.mkdir(join(path, 'dist'), { recursive: true })
  await fs.mkdir(join(path, 'a', 'b'), { recursive: true })
  for (const folder of ['dist', 'a/b'])
    await fs.writeFile(join(path, folder, 'shots.csv'), 'title,description\n1,雪山\n')
  await fs.writeFile(join(path, '.private.txt'), '雪山')
  await fs.writeFile(join(dir, 'outside.txt'), '雪山')
  await fs.symlink(join(dir, 'outside.txt'), join(path, 'link.txt'))
  await fs.symlink(dir, join(path, 'loop'))
  const media = new MediaService(join(dir, 'state'), {} as never)
  await media.initialize()
  await fs.writeFile(join(path, 'ref.png'), 'reference')
  const recipe = await saveSeed(path, path, seed)
  const index = new SearchIndex(),
    source = localSearch(path, media)
  const read = t.mock.method(source, 'read')
  const draft = await all(index, source, { path, field: 'prompt', state: 'draft' })
  assert.equal(draft[0].item.path, recipe)
  assert.ok(draft[0].snippet?.includes('雪山'))
  assert.equal(read.mock.callCount(), 0)
  await fs.writeFile(join(path, seed.outputName), 'mock')
  await media.archive.attach(path, recipe, seed)
  await fs.rename(join(path, seed.outputName), join(path, 'renamed.png'))
  const hits = await all(index, source, { path })
  assert.deepEqual(
    hits.map((h) => h.item.name),
    ['renamed.png', 'shots.csv']
  )
  assert.equal(read.mock.callCount(), 1)
  assert.equal(
    (await all(index, source, { path, query: 'REF.png', field: 'reference', state: 'completed' }))[0].item
      .name,
    'renamed.png'
  )
  assert.equal((await all(index, source, { path, kind: 'table' })).length, 1)
  assert.equal(read.mock.callCount(), 1)
  await fs.writeFile(join(path, 'a/b/shots.csv'), 'changed')
  assert.equal((await all(index, source, { path, field: 'body' })).length, 0)
  assert.equal(read.mock.callCount(), 2)
  await assert.rejects(all(index, source, { path: dir }))
  await assert.rejects(all(index, source, { path: join(path, 'loop') }))
})
test('cloud: search stays within tenant and selected subtree, returning one visible result per seed/output', async (t) => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  const a = new Storage(db, 'a'),
    b = new Storage(db, 'b'),
    index = new SearchIndex()
  a.mkdir(CLOUD_ROOT, 'art')
  const path = CLOUD_ROOT + '/art'
  a.upload(CLOUD_ROOT, 'ref.png', Buffer.from('reference'))
  a.upload(CLOUD_ROOT, 'other.md', Buffer.from('雪山'))
  a.upload(path, seed.outputName, Buffer.from('output'))
  const recipe = a.saveSeed(path, seed)
  a.attachSeed(recipe, seed)
  const results = await all(index, a.searchSource(), { path })
  assert.deepEqual(
    results.map((h) => h.item.name),
    [seed.outputName]
  )
  assert.equal(results[0].field, 'prompt')
  assert.equal(
    (await all(index, a.searchSource(), { query: 'ref', field: 'reference', kind: 'image' })).length,
    1
  )
  assert.equal((await all(index, b.searchSource(), {}, 'b')).length, 0)
  assert.equal((await all(index, a.searchSource(), { field: 'body' })).length, 1)
})
test('a cursor is tenant scoped and single-use; large content reads are bounded and cache invalidates by revision', async () => {
  const index = new SearchIndex()
  const source: SearchSource = {
    batches: () => [
      Array.from({ length: 201 }, (_, i) => ({
        entry: {
          name: i + '.md',
          id: String(i),
          path: '/' + i,
          kind: 'file',
          fileType: 'text',
          mtime: 42,
          size: 1e9,
        },
      })),
    ],
    read: (_, bytes) => {
      assert.equal(bytes, 512 * 1024)
      return '雪山'
    },
  }
  const first = await index.page('a', defaults, source)
  assert.ok(first.cursor && first.truncated > 0)
  const next = { cursor: first.cursor! }
  await assert.rejects(index.page('b', next, source))
  await index.page('a', { ...next, cancel: true }, source)
  await assert.rejects(index.page('a', next, source))
  assert.equal((await all(index, source, {})).length, 201)
})

test('cloud wide directory resumes at keyset boundaries without loading the canvas', async (t) => {
  const db = openStore(':memory:')
  t.after(() => db.close())
  const a = new Storage(db, 'many'),
    index = new SearchIndex()
  for (let i = 0; i < 1050; i++) a.upload(CLOUD_ROOT, 'shot-' + i + '.txt', Buffer.from(String(i)))
  const hits = await all(index, a.searchSource(), { query: 'shot-', field: 'name' })
  assert.equal(hits.length, 1050)
  assert.equal(new Set(hits.map((h) => h.item.path)).size, 1050)
})
