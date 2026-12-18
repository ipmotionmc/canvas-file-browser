// Use the regular Node test loader. This benchmark creates only disposable
// empty assets and validates enumeration without depending on directory order.
import { mkdtemp, realpath, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { manifestSchema } from '../src/core/plugins.ts'
import { assetPage } from '../src/core/pluginWire.ts'
import { pluginAccess } from '../src/main/plugins/access.ts'
import { folderCards } from '../src/main/plugins/catalog.ts'
import { listDir } from '../src/main/localSource.ts'

const root = await realpath(await mkdtemp(join(tmpdir(), 'bohu-plugin-benchmark-')))
const target = join(root, 'Feature.cut')
const manifest = manifestSchema.parse({
  apiVersion: 1, id: 'bench', name: 'Benchmark', match: { marker: 'timeline.json', suffix: '.cut' },
  thumbnail: { label: 'CUT', color: '#394688', layout: 'timeline' },
})
const view = pluginAccess(root, target, manifest, () => true, async () => false)
try {
  await mkdir(target)
  await writeFile(join(target, 'timeline.json'), '{}')
  const assets = join(target, 'assets')
  await mkdir(assets)
  let counter = 0
  for (const size of [4095, 4096, 4097, 50000]) {
    await Promise.all(Array.from({ length: 16 }, async () => {
      while (counter < size) await writeFile(join(assets, 'clip-' + counter++ + '.webm'), '')
    }))
    const start = performance.now()
    const [entry] = await listDir(root, folderCards(root, [{ manifest, digest: 'a'.repeat(64), view: 'bench' }]))
    assert.equal(entry.plugin?.id, 'bench')
    assert.equal(entry.childCount, undefined)
    const card = performance.now() - start
    let url = 'bohu-plugin://benchmark/page?path=assets', requests = 0
    const names = new Set<string>()
    do {
      const page = assetPage.parse(await (await view(new Request(url))).json())
      requests++
      for (const item of page.items) {
        assert.ok(!names.has(item.name))
        names.add(item.name)
      }
      url = page.next ? 'bohu-plugin://benchmark/page?path=assets&cursor=' + page.next : ''
    } while (url)
    assert.equal(names.size, size)
    console.log({ size, requests, cardMs: card.toFixed(2), enumerationMs: (performance.now() - start - card).toFixed(2) })
  }
} finally {
  view.close()
  await rm(root, { recursive: true, force: true })
}
