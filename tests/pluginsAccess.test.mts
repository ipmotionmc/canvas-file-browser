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
