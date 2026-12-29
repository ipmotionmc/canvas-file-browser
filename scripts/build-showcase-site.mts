// Prepare a separate local gallery. Only files listed in the reviewed manifest
// go into this build. The desktop profile and project directories stay private.
import { copyMedia, verifyMedia } from '../src/main/recording/mediaStore.ts'
import { mediaPath, canDetach } from '../src/core/replay/limits.ts'
import { mkdir, readFile, copyFile, writeFile } from 'node:fs/promises'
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
import { chapterPosters } from './chapter-posters.mts'
import { createHash } from 'node:crypto'

const args = process.argv.slice(2)
const share = args.includes('--share')
const mediaBase = share ? process.env.SHOWCASE_MEDIA_BASE?.trim() : undefined
if (mediaBase) {
  const url = new URL(mediaBase)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href !== mediaBase ||
    !url.pathname.endsWith('/')
  )
    throw Error('SHOWCASE_MEDIA_BASE 需为以 / 结尾的公开 HTTPS 目录地址')
}
const manifest = resolve(args.find((arg) => arg !== '--share') ?? 'showcase.json')
const root = dirname(manifest)
const entries = z
  .array(
    z.object({
      slug: z.string().regex(/^[a-z0-9-]{1,48}$/),
      edition: z.object({ of: z.string().min(1), label: z.string().trim().min(1) }).optional(),
      name: z.string().min(1),
      category: z.string().min(1),
      description: z.string().min(1),
      poster: z.string().endsWith('.webp'),
      replay: z.string().endsWith('.canvas-replay.json'),
    })
  )
  .min(1)
  .parse(JSON.parse(await readFile(manifest, 'utf8')))
const outDir = resolve(
  mediaBase ? 'dist/website-cdn' : share ? 'dist/website-share' : 'dist/website-showcase'
)
const cases: ReplayCase[] = []
const bySlug = new Map<string, ReplayCase>()
const stills = new Map<string, Buffer>()
const assets: Array<() => Promise<void>> = []
for (const item of entries) {
  const src = resolve(root, item.replay)
  const bundle = parseReplay(JSON.parse(await readFile(src, 'utf8')), { allowExternal: true })
  await verifyResources(bundle.resources, (r) => verifyMedia(dirname(src), r))
  const cover = `film-${item.slug}` as const
  const file = cover + '.canvas-replay.json'
  if ([...CASES, ...cases].some((c) => c.id === bundle.id || c.file === file))
    throw new Error('案例重复 ' + item.name)
  const state = new ReplayTimeline(bundle).atSequence(bundle.operations.length)
  const node = state.nodes[bundle.presentation.featuredNodeIds?.[0] ?? '']
  const version = node && state.versions[node.versionIds.at(-1)!]
  const media = version && !version.unavailable && bundle.resources[version.resourceId]
  if (!media || media.mime !== 'video/mp4') throw new Error('第一项交付须为完整 MP4 ' + item.name)
  const edit = withConversationPacing(bundle.operations, bundle.presentation.segments)
  const duration = formatTime(presentationDuration(edit))
  const posters = await chapterPosters(bundle, dirname(src))
  const chapterImages = Object.fromEntries(
    [...posters].map(([id, bytes]) => {
      const path = 'covers/shot-' + createHash('sha256').update(bytes).digest('hex').slice(0, 24) + '.jpg'
      stills.set(path, bytes)
      return [id, path]
    })
  )
  cases.push({
    id: bundle.id,
    name: item.name,
    category: item.category,
    description: item.description,
    cover,
    file,
    real: true,
    film: true,
    filmFile: mediaPath(media),
    chapterImages,
    turns: bundle.operations.filter((op) => op.type === 'message.created' && op.data.role === 'user').length,
    edition: item.edition,
    duration,
  })
  bySlug.set(item.slug, cases.at(-1)!)
  // Store each media hash once for the film player, timeline and canvas.
  // Re-read during emission so the build retains no large bundles across cases.
  const id = bundle.id
  assets.push(async () => {
    const data = parseReplay(JSON.parse(await readFile(src, 'utf8')), { allowExternal: true })
    if (data.id !== id) throw Error('构建期间案例已更改')
    await verifyResources(data.resources, (r) => copyMedia(dirname(src), outDir, r))
    for (const r of Object.values(data.resources)) {
      if (!canDetach(r.mime) || !r.size || r.encoding === 'external') continue
      await writeFile(resolve(outDir, mediaPath(r)), resourceBytes(r))
      r.encoding = 'external'
      r.data = ''
    }
    parseReplay(data, { allowExternal: true })
    await writeFile(resolve(outDir, file), JSON.stringify(data))
    await copyFile(resolve(root, item.poster), resolve(outDir, 'covers', cover + '.webp'))
  })
}
for (const item of cases) {
  if (!item.edition) continue
  const parent = bySlug.get(item.edition.of)
  if (!parent || parent.edition) throw Error('历史版本需要关联到一个独立的主作品 ' + item.name)
  item.edition = { ...item.edition, of: parent.id }
}
await build({
  configFile: resolve('vite.website.config.ts'),
  // Vite copies public/ in full by default, including unrelated recordings.
  ...(share && { publicDir: false }),
  define: {
    __SHOWCASE_CASES__: JSON.stringify(cases),
    __SHARE_ONLY__: JSON.stringify(share),
    __SHOWCASE_MEDIA_BASE__: JSON.stringify(mediaBase ?? ''),
  },
  plugins: share
    ? [
        {
          name: 'unlisted-showcase',
          transformIndexHtml: () => [
            {
              tag: 'meta',
              attrs: { name: 'robots', content: 'noindex, nofollow' },
              injectTo: 'head' as const,
            },
          ],
        },
      ]
    : [],
  build: { outDir },
})
for (const release of ['mac-release.json', 'windows-release.json'])
  await copyFile(resolve('website', release), resolve(outDir, release))
await mkdir(resolve(outDir, 'covers'), { recursive: true })
await mkdir(resolve(outDir, 'replay-media'), { recursive: true })
for (const [path, bytes] of stills) await writeFile(resolve(outDir, path), bytes)
for (const write of assets) await write()
console.table(cases.map(({ name, duration, id }) => ({ name, duration, id })))
// The home page's live build (vite --mode live) names the published works from this list.
if (mediaBase) await writeFile(resolve('dist/live-cases.json'), JSON.stringify(cases, null, 2) + '\n')
