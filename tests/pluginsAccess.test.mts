import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, link, rm, symlink, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pluginAccess } from '../src/main/plugins/access.ts'
import { manifestSchema } from '../src/core/plugins.ts'

const defaults = { id: 'cut', apiVersion: 1, name: 'Cut', thumbnail: { label: 'CUT', color: '#123456' } }
const project = manifestSchema.parse({ ...defaults, match: { marker: 'cut.json' }, writeMarker: true })
const req = (path: string, init?: RequestInit) => new Request('bohu-plugin://view/' + path, init)
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'bohu-access-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = join(root, 'film')
  await mkdir(target)
  const marker = join(target, 'cut.json')
  await writeFile(marker, '{}')
  await writeFile(join(target, 'shot.mp4'), '1234567890')
  await writeFile(join(root, 'other'), 'private')
  return { root, target, marker }
}

test('guests see only their selected file or visible project descendants', async t => {
  const { root, target, marker } = await fixture(t)
  const file = pluginAccess(root, marker, manifestSchema.parse({ ...defaults, match: { extensions: ['.json'] } }), () => true, async () => true)
  assert.equal(await (await file(req('text'))).text(), '{}')
  for (const url of ['text?path=shot.mp4', 'asset?path=cut.json', 'list']) assert.equal((await file(req(url))).status, 403)
  await symlink(root, join(target, 'outside'))
  await link(join(root, 'other'), join(target, 'linked'))
  await writeFile(join(target, '.secret'), 'private')
  let active = true
  const view = pluginAccess(root, target, project, () => active, async () => false)
  for (const path of ['../other', '..%2fother', 'outside/other', 'linked', 'C:%5cfile', '.secret', '/abs', '.canvas/config']) {
    assert.equal((await view(req('text?path=' + path))).status, 403, path)
    assert.equal((await view(req('asset?path=' + path))).status, 403, path)
  }
  assert.doesNotMatch(await (await view(req('list'))).text(), /outside|secret/)
  const range = await view(req('asset?path=shot.mp4', { headers: { Range: 'bytes=2-4' } }))
  assert.equal(range.status, 206)
  assert.equal(await range.text(), '345')
  assert.equal((await view(req('asset?path=shot.mp4', { headers: { Range: 'bytes=100-' } }))).status, 416)
  active = false
  assert.equal((await view(req('text'))).status, 410)
})

test('marker saves require a snapshot, explicit capability, valid JSON and host confirmation', async t => {
  const { root, target, marker } = await fixture(t)
  let allowed = false
  const view = pluginAccess(root, target, project, () => true, async path => allowed && path === marker)
  const save = (body = '{"clips":[]}') => req('save', { method: 'POST', body })
  assert.equal((await view(save())).status, 409)
  await view(req('text'))
  assert.equal((await view(save())).status, 403)
  allowed = true
  assert.equal((await view(save('{'))).status, 403)
  assert.equal((await view(save())).status, 204)
  assert.equal(await readFile(marker, 'utf8'), '{"clips":[]}')
  await writeFile(marker, '{"changed":true}')
  assert.equal((await view(save())).status, 409)
  const readOnly = pluginAccess(root, target, { ...project, writeMarker: false }, () => true, async () => true)
  await readOnly(req('text'))
  assert.equal((await readOnly(save())).status, 403)
  assert.equal(await readFile(marker, 'utf8'), '{"changed":true}')
})

test('CSV previews share native quoting and reject excessive rectangular expansion', async t => {
  const { root } = await fixture(t)
  const path = join(root, 'sample.csv')
  const manifest = manifestSchema.parse({ ...defaults, match: { extensions: ['.csv'] } })
  const view = pluginAccess(root, path, manifest, () => true, async () => false)
  await writeFile(path, 'a,b\n"one,two",three')
  const result = await view(req('table'))
  assert.equal(await result.text(), JSON.stringify({ headers: ['a','b'], rows: [['one,two','three']] }))
  await writeFile(path, ','.repeat(1000) + '\nx'.repeat(1000))
  assert.equal((await view(req('table'))).status, 403)
})

test('changing the root while native confirmation is open cancels a save', async t => {
  const { root, target, marker } = await fixture(t)
  let active = true
  const view = pluginAccess(root, target, project, () => active, async () => {
    active = false
    return true
  })
  assert.equal((await view(req('marker'))).status, 200)
  assert.equal((await view(req('save', { method: 'POST', body: '{"clips":[]}' }))).status, 410)
  assert.equal(await readFile(marker, 'utf8'), '{}')
})

test('a second read never authorizes overwriting a newer edit', async t => {
  const { root, target, marker } = await fixture(t)
  for (const method of ['marker', 'text']) {
    const access = pluginAccess(root, target, project, () => true, async () => true)
    await writeFile(marker, '{"v":1}')
    await access(req('marker'))
    const first = await access(req('snapshot'))
    const { revision } = snapshot.parse(await first.json())
    await writeFile(marker, '{"v":2}')
    await access(req(method))
    const fresh = snapshot.parse(await (await access(req('snapshot'))).json())
    const save = (query: string) => access(req('save' + query, { method: 'POST', body: '{"v":3}' }))
    assert.equal((await save('')).status, 409)
    assert.equal((await save('?revision=' + revision)).status, 409)
    assert.equal(await readFile(marker, 'utf8'), '{"v":2}')
    assert.equal((await save('?revision=' + fresh.revision)).status, 204)
    assert.equal(await readFile(marker, 'utf8'), '{"v":3}')
  }
})

import { z } from 'zod'
const snapshot = z.object({ revision: z.string() })
const page = z.object({ items: z.array(z.object({ name: z.string() })), next: z.string().nullable() })

test('paged discovery enumerates large folders and detects invalidated cursors', async t => {
  const { root, target } = await fixture(t)
  const access = pluginAccess(root, target, project, () => true, async () => false)
  t.after(() => access.close())
  let i = 0
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (i < 4097) await writeFile(join(target, 'clip-' + i++), '')
  }))
  const names = new Set<string>()
  let path = 'page'
  do {
    const result = page.parse(await (await access(req(path))).json())
    for (const item of result.items) names.add(item.name)
    path = result.next ? 'page?cursor=' + result.next : ''
  } while (path)
  assert.equal(names.size, 4099)
  const start = page.parse(await (await access(req('page'))).json())
  await writeFile(join(target, 'new'), '')
  assert.equal((await access(req('page?cursor=' + start.next))).status, 409)
})

import { draftStore } from '../src/main/plugins/drafts.ts'

test('unsaved drafts survive teardown, stay bound to the package and never silently overwrite disk', async t => {
  const { root, target, marker } = await fixture(t)
  const drafts = draftStore(root, root, target, 'version-1')
  const view = () => pluginAccess(root, target, project, () => true, async () => true, drafts)
  const first = view()
  const { revision } = snapshot.parse(await (await first(req('snapshot'))).json())
  const body = '{"title":"Draft"}'
  assert.equal((await first(req('draft?revision=' + revision, { method: 'POST', body }))).status, 204)
  first.close()
  assert.equal(await draftStore(root, root, target, 'version-2').read(), null)
  await writeFile(marker, '{"title":"External"}')
  const reopened = view()
  assert.deepEqual(await (await reopened(req('draft'))).json(), { revision, value: { title: 'Draft' } })
  await reopened(req('snapshot'))
  assert.equal((await reopened(req('save?revision=' + revision, { method: 'POST', body }))).status, 409)
  assert.equal((await reopened(req('draft', { method: 'DELETE' }))).status, 204)
  assert.equal(await drafts.read(), null)
})
