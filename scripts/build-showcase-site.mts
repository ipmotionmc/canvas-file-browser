// Prepare a separate local gallery. Only files listed in the reviewed manifest
// go into this build. The desktop profile and project directories stay private.
import { readFile, copyFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { build } from 'vite'
import { z } from 'zod'
import {
  parseReplay,
  presentationDuration,
  resourceBytes,
  verifyResources,
  ReplayTimeline,
} from '../src/core/operations.ts'
import { withConversationPacing } from '../website/src/player/conversationPacing.ts'
import { formatTime } from '../website/src/player/format.ts'
import { CASES, type ReplayCase } from '../website/src/cases.ts'

const manifest = resolve(process.argv[2] ?? 'showcase.json')
const root = dirname(manifest)
const entries = z
  .array(
    z.object({
      slug: z.string().regex(/^[a-z0-9-]{1,48}$/),
      name: z.string().min(1),
      category: z.string().min(1),
      description: z.string().min(1),
      poster: z.string().endsWith('.webp'),
      replay: z.string().endsWith('.canvas-replay.json'),
    })
  )
  .min(1)
  .parse(JSON.parse(await readFile(manifest, 'utf8')))
const outDir = resolve('dist/website-showcase')
const cases: ReplayCase[] = []
const assets: Array<() => Promise<void>> = []
for (const item of entries) {
  const src = resolve(root, item.replay)
  const bundle = parseReplay(JSON.parse(await readFile(src, 'utf8')))
  await verifyResources(bundle.resources)
  const cover = `film-${item.slug}` as const
  const file = cover + '.canvas-replay.json'
  const filmFile = cover + '.mp4'
  if ([...CASES, ...cases].some((c) => c.id === bundle.id || c.file === file))
    throw new Error('案例重复 ' + item.name)
  const state = new ReplayTimeline(bundle).atSequence(bundle.operations.length)
  const node = state.nodes[bundle.presentation.featuredNodeIds?.[0] ?? '']
  const version = node && state.versions[node.versionIds.at(-1)!]
  const media = version && !version.unavailable && bundle.resources[version.resourceId]
  if (!media || media.mime !== 'video/mp4') throw new Error('第一项交付须为完整 MP4 ' + item.name)
  const edit = withConversationPacing(bundle.operations, bundle.presentation.segments)
  const duration = formatTime(presentationDuration(edit))
  cases.push({
    id: bundle.id,
    name: item.name,
    category: item.category,
    description: item.description,
    cover,
    file,
    real: true,
    film: true,
    filmFile,
    duration,
  })
  const film = resourceBytes(media)
  assets.push(async () => {
    await copyFile(src, resolve(outDir, file))
    await copyFile(resolve(root, item.poster), resolve(outDir, 'covers', cover + '.webp'))
    await writeFile(resolve(outDir, filmFile), film)
  })
}
await build({
  configFile: resolve('vite.website.config.ts'),
  define: { __SHOWCASE_CASES__: JSON.stringify(cases) },
  build: { outDir },
})
for (const write of assets) await write()
console.table(cases.map(({ name, duration, id }) => ({ name, duration, id })))
