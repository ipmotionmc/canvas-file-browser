import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canvasKind, manifestSchema } from '../src/core/plugins.ts'
import { decorate, discover, approve, folderCards } from '../src/main/plugins/catalog.ts'
import { listDir, statEntry } from '../src/main/localSource.ts'

const manifest = {
  apiVersion: 1, id: 'notes', name: 'Notes', match: { extensions: ['.note'] },
  thumbnail: { label: 'NOTE', color: '#004488' },
}

async function fixture(t: TestContext) {
  const data = await realpath(await mkdtemp(join(tmpdir(), 'bohu-plugin-')))
  t.after(() => rm(data, { recursive: true, force: true }))
  const root = join(data, 'project')
  const dir = join(root, '.canvas', 'plugins', 'notes')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'plugin.json'), JSON.stringify(manifest))
  await writeFile(join(dir, 'view.html'), '<p>Notes</p>')
  return { root, dir, data }
}

test('plugin manifest is strict and constrains matches, paths and writes', () => {
  for (const patch of [
    { apiVersion: 2 }, { id: '../out' }, { node: true }, { writeMarker: true },
    { match: { extensions: [''] } }, { match: { marker: '../outside.json' } },
    { match: { marker: '.hidden.json' } }, { match: { marker: 'settings.json', extensions: ['.js'] } },
  ]) assert.equal(manifestSchema.safeParse({ ...manifest, ...patch }).success, false)
})

test('packages require a local approval tied to scope, location and bytes', async t => {
  const { root, data, dir } = await fixture(t)
  const file = join(root, 'Chapter.NOTE')
  await writeFile(file, 'text')
  const first = await discover(root, data)
  assert.equal(first.active.length, 0)
  const digest = first.catalog.items[0].digest!
  await approve(data, digest, true)
  const { active } = await discover(root, data)
  const [entry] = await decorate(active, [(await statEntry(file))!])
  assert.equal(entry.plugin?.digest, digest)
  await writeFile(join(dir, 'view.html'), 'modified')
  assert.equal((await discover(root, data)).active.length, 0)
  assert.equal(active[0].view, '<p>Notes</p>')
  await writeFile(join(dir, 'view.html'), '<p>Notes</p>')
  await approve(data, digest, false)
  assert.equal((await discover(root, data)).active.length, 0)
})

test('folder plugins require a real marker and stay directories for file operations', async t => {
  const { root, data, dir } = await fixture(t)
  await writeFile(join(dir, 'plugin.json'), JSON.stringify({ ...manifest, match: { suffix: '.cut', marker: 'edit.json' } }))
  const broken = join(dir, '..', 'broken')
  await mkdir(broken)
  await writeFile(join(broken, 'plugin.json'), '{')
  const { catalog } = await discover(root, data)
  assert.ok(catalog.items[0].error)
  await approve(data, catalog.items[1].digest!, true)
  const { active } = await discover(root, data)
  const paths = ['plain', 'test.cut', 'empty.cut', 'linked.cut'].map(name => join(root, name))
  for (const path of paths) await mkdir(path)
  for (const path of paths.slice(0, 2)) await writeFile(join(path, 'edit.json'), '{}')
  await symlink(join(paths[0], 'edit.json'), join(paths[3], 'edit.json'))
  const entries = await decorate(active, await Promise.all(paths.map(async path => (await statEntry(path))!)))
  assert.deepEqual(entries.map(canvasKind), ['dir', 'file', 'dir', 'dir'])
  assert.equal(entries[1].kind, 'dir')
})

test('local listings skip counting project contents and limit marker previews', async t => {
  const { root, data } = await fixture(t)
  const spec = { ...manifest, id: 'film', match: { marker: 'edit.json' },
    thumbnail: { ...manifest.thumbnail, titleField: 'title' } }
  const examples = [{ manifest: JSON.stringify(spec), view: '<p>Film</p>' }]
  const { catalog } = await discover(root, data, examples)
  await approve(data, catalog.items.find(item => item.id === 'film')!.digest!, true)
  const { active } = await discover(root, data, examples)
  const film = join(root, 'project')
  await mkdir(film)
  await mkdir(join(root, 'ordinary'))
  await writeFile(join(film, 'edit.json'), '{"title":"Sunset"}')
  const folders = folderCards(root, active)
  const [ordinary, project] = await listDir(root, folders)
  assert.equal(ordinary.childCount, 0)
  assert.equal(project.childCount, undefined)
  assert.equal(project.plugin?.title, 'Sunset')
  await writeFile(join(film, 'edit.json'), JSON.stringify({ title: 'A'.repeat(65536) }))
  const [, large] = await listDir(root, folders)
  assert.equal(large.plugin?.id, 'film')
  assert.equal(large.plugin?.title, undefined)
})

test('enabled project packages precede user packages and built-in examples', async t => {
  const { root, data } = await fixture(t)
  const user = join(data, 'plugins', manifest.id)
  await mkdir(user, { recursive: true })
  await writeFile(join(user, 'plugin.json'), JSON.stringify(manifest))
  await writeFile(join(user, 'view.html'), 'user')
  const examples = [{ manifest: JSON.stringify(manifest), view: 'example' }]
  const { catalog } = await discover(root, data, examples)
  assert.deepEqual(catalog.items.map(item => item.scope), ['project', 'user', 'example'])
  for (const item of catalog.items) await approve(data, item.digest!, true)
  const path = join(root, 'document.note')
  await writeFile(path, 'sample')
  for (const item of catalog.items) {
    const { active } = await discover(root, data, examples)
    assert.equal((await decorate(active, [(await statEntry(path))!]))[0].plugin?.digest, item.digest)
    await approve(data, item.digest!, false)
  }
})

test('raw seed paths are reserved even before media enrichment', async t => {
  const { root, data } = await fixture(t)
  const examples = [{ manifest: JSON.stringify({ ...manifest, match: { extensions: ['.json'] } }), view: 'test' }]
  const registry = await discover(root, data, examples)
  await approve(data, registry.catalog.items[1].digest!, true)
  const path = join(root, 'image.SEED.json')
  await writeFile(path, '{}')
  const [entry] = await decorate((await discover(root, data, examples)).active, [(await statEntry(path))!])
  assert.equal(entry.plugin, undefined)
})

test('disabling an installation suppresses an approved rollback, including old digest lists', async t => {
  const { root, dir, data } = await fixture(t)
  const scan = async () => (await discover(root, data)).catalog.items[0]
  const first = await scan()
  await writeFile(join(data, 'plugin-approvals.json'), JSON.stringify([first.digest]))
  assert.equal((await scan()).enabled, true)
  await writeFile(join(dir, 'view.html'), 'Second')
  const second = await scan()
  assert.equal(second.enabled, false)
  await approve(data, second.digest!, true, second.installation)
  assert.equal((await scan()).enabled, true)
  await approve(data, second.digest!, false, second.installation)
  await writeFile(join(dir, 'view.html'), '<p>Notes</p>')
  assert.equal((await scan()).enabled, false)
})

test('authoring diagnostics catch broken scripts before trust and never evaluate them', async t => {
  const { root, dir, data } = await fixture(t)
  await writeFile(join(dir, 'view.html'), '<script type="module">await bohu.info(); const = 1</script>')
  assert.match((await discover(root, data)).catalog.items[0].error!, /view.html/)
  await writeFile(join(dir, 'view.html'), '<script>throw Error("must not execute")</script>')
  assert.ok((await discover(root, data)).catalog.items[0].digest)
  await writeFile(join(dir, 'plugin.json'), JSON.stringify({ ...manifest, thumbnail: { ...manifest.thumbnail, provider: true } }))
  await writeFile(join(dir, 'thumbnail.js'), 'window.run = (')
  assert.match((await discover(root, data)).catalog.items[0].error!, /thumbnail.js/)
})

test('folder routing can require both a versioned marker field and real assets directory', async t => {
  const { root, data } = await fixture(t)
  const match = { suffix: '.cut', marker: 'timeline.json', requires: [{ name: 'media', kind: 'dir' }],
    where: { field: 'format', equals: 'cut/v1' } }
  const examples = [{ manifest: JSON.stringify({ ...manifest, match }), view: 'cut' }]
  const scan = await discover(root, data, examples)
  await approve(data, scan.catalog.items[1].digest!, true)
  const cards = folderCards(root, (await discover(root, data, examples)).active)
  const folder = join(root, 'A.cut'), marker = join(folder, 'timeline.json')
  await mkdir(folder)
  await writeFile(marker, '{"format":"cut/v1"}')
  assert.equal((await statEntry(folder, true, cards))?.plugin, undefined)
  await mkdir(join(folder, 'media'))
  assert.equal((await statEntry(folder, true, cards))?.plugin?.id, 'notes')
  for (const invalid of ['{', '{}', '{"format":"cut/v2"}']) {
    await writeFile(marker, invalid)
    assert.equal((await statEntry(folder, true, cards))?.plugin, undefined)
  }
})

import { install, pack, unpack } from '../src/main/plugins/bundles.ts'
import { diskPackage } from '../src/main/plugins/catalog.ts'

test('portable packages install untrusted, archive upgrades, and refuse unexpected replacements', async t => {
  const { data, root, dir } = await fixture(t)
  const files = await diskPackage(dir)
  assert.equal(unpack(pack(files)).files.view, files.view)
  assert.throws(() => unpack(JSON.stringify({ format: 'bohu-plugin/v1', files: { ...files, extra: '../' } })))
  await install(data, files)
  assert.equal((await discover(root, data)).active.length, 0)
  const newer = { ...files, view: 'updated' }
  await assert.rejects(install(data, newer))
  const backup = await install(data, newer, files)
  assert.ok(backup)
  assert.equal((await diskPackage(backup)).view, files.view)
  await install(data, await diskPackage(backup), newer)
  assert.equal((await diskPackage(join(data,'plugins','notes'))).view, files.view)
})

test('icon plugins occupy a centered square without changing the preview buffer format', async () => {
  const { iconFrame } = await import('../src/renderer/src/plugins/thumbnail.ts')
  const thumbnail = { ...manifest.thumbnail, layout: 'icon', provider: true }
  assert.deepEqual(manifestSchema.parse({ ...manifest, thumbnail }).thumbnail, thumbnail)
  assert.deepEqual(iconFrame({ x: 7, y: 9, w: 256, h: 160 }), { x: 55, y: 9, w: 160, h: 160 })
  assert.deepEqual(iconFrame({ x: 1, y: 2, w: 48, h: 120 }), { x: 1, y: 38, w: 48, h: 48 })
})
