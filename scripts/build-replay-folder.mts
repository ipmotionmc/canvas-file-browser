// Build a portable, offline player in a new directory, without embedding video data in JavaScript.
// node --experimental-transform-types --import ./scripts/register-types.mjs scripts/build-replay-folder.mts source.canvas-replay.json new-folder
import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { build } from 'vite'
import { parseReplay, verifyResources } from '../src/core/operations.ts'
import { MAX_REPLAY_FILE_BYTES } from '../src/core/replay/limits.ts'
import { exportFolder } from '../src/main/recording/export.ts'
import { verifyMedia } from '../src/main/recording/mediaStore.ts'
import { chapterPosters } from './chapter-posters.mts'

const [input, target] = process.argv.slice(2)
if (!input || !target) throw Error('请传入一份回放清单和新的输出目录')
const source = resolve(input)
if ((await stat(source)).size > MAX_REPLAY_FILE_BYTES) throw Error('清单超过 96 MiB')
const bundle = parseReplay(JSON.parse(await readFile(source, 'utf8')), { allowExternal: true })
await verifyResources(bundle.resources, (r) => verifyMedia(dirname(source), r))

const result = await build({
  configFile: resolve('vite.website.config.ts'),
  build: {
    write: false,
    copyPublicDir: false,
    cssCodeSplit: false,
    rollupOptions: {
      input: resolve('website/src/offline.tsx'),
      output: { format: 'iife', inlineDynamicImports: true },
    },
  },
  logLevel: 'error',
})
if (Array.isArray(result) || !('output' in result)) throw Error('未生成离线播放器')
const script = result.output.find((c) => c.type === 'chunk' && c.isEntry)
const style = result.output.find((c) => c.type === 'asset' && c.fileName.endsWith('.css'))
if (script?.type !== 'chunk' || style?.type !== 'asset') throw Error('离线播放器缺少资源')

const escaped = JSON.stringify(bundle).replaceAll('<', '\\u003c')
const posters = await chapterPosters(bundle, dirname(source), { offline: true })
const images = Object.fromEntries(
  [...posters].map(([id, bytes]) => [id, 'data:image/jpeg;base64,' + bytes.toString('base64')])
)
const html = `<!doctype html><html lang="zh-CN">
<head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' blob: file: data:; media-src 'self' blob: file:; connect-src 'self' blob:; font-src 'self' data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>创作回放 · 唐伯虎</title><style>${style.source}</style></head>
<body><div id="root"></div><script id="recording" type="application/json">${escaped}</script>
<script id="chapter-images" type="application/json">${JSON.stringify(images).replaceAll('<', '\\u003c')}</script>
<script>${script.code.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
await exportFolder(bundle, dirname(source), target)
await writeFile(join(target, 'index.html'), html, { mode: 0o600, flag: 'wx' })
console.log(join(target, 'index.html'))
