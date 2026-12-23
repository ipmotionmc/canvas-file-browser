/** Copied into a checkout of the editor as bohu/ and run there by scripts/build-editor.mjs. OUT is where the page goes. */
import base from '../vite.config'
import { fileURLToPath } from 'node:url'
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { patches } from './patches'
import names from './names.json'

const here = fileURLToPath(new URL('.', import.meta.url)), top = join(here, '..'), out = process.env.OUT!
const used = new Set<number>(), packages = new Map<string, string>()
const slash = (path: string) => path.replaceAll('\\', '/')
const models = /^(@huggingface\/transformers|kokoro-js|onnxruntime-web(\/.*)?)$/
/** The same for the page and for its workers, which are built on their own. */
const adapt = () => ({
  name: 'bohu', enforce: 'pre' as const,
  resolveId(id: string) {
    if (/(^|\/)handles-db$/.test(id)) return join(here, 'handles-db.ts')
    if (/(^|\/)font-catalog$/.test(id)) return join(here, 'fonts.ts')
    if (models.test(id)) return join(here, 'noai.ts')
  },
  transform(code: string, id: string) {
    const path = slash(id.split('?')[0]), at = path.lastIndexOf('/node_modules/')
    if (at >= 0) {
      const name = /^(@[^/]+\/)?[^/]+/.exec(path.slice(at + 14))![0]
      packages.set(name, path.slice(0, at + 14) + name)
      return
    }
    const file = path.slice(slash(top).replace(/\/$/, '').length + 1)
    if (!file.startsWith('src/')) return
    let text = code.replaceAll('\r\n', '\n')
    patches.forEach(([wanted, find, put], n) => {
      if (wanted !== file) return
      const next = text.replace(find as string, put)
      if (next === text) throw Error('补丁不再适用：' + file + '\n' + find)
      text = next
      used.add(n)
    })
    // Large media has an address of its own instead of an object URL. See env.js.
    text = text.replace(/([\w.!]+)(\?)?\.startsWith\('blob:'\)/g, (_, name, maybe) => maybe ? `(${name} && (globalThis as any).__bohuObjectUrl(${name}))` : `(globalThis as any).__bohuObjectUrl(${name})`)
    // Names of effects, transitions and styles are written in the code. They are looked up where they are shown.
    if (/^src\/features\/.*\.tsx$/.test(file)) text = text
      .replace(/(?<![=$])\{(\w+(?:\.\w+)*\.(?:name|label))\}|(?<= label=)\{(parameter\.label)\}/g, (_, a, b) => `{(globalThis as any).__bohuName(${a ?? b})}`)
      .replace(/(>\s*)([A-Z][^<>{}\n]+?)(\s*<\/)/g, (all, before, words, after) => Object.hasOwn(names, words) ? `${before}{(globalThis as any).__bohuName(${JSON.stringify(words)})}${after}` : all)
      .replace(/((?:aria-label|title|placeholder|data-tooltip|label|tooltip)=)"([A-Z][^"\n]+)"/g, (all, name, words) => Object.hasOwn(names, words) ? `${name}{(globalThis as any).__bohuName(${JSON.stringify(words)})}` : all)
    if (file === 'src/shared/typography/text-style-presets.ts') text = text.replace(/(title|subtitle|eyebrow): ('[^']+')/g, '$1: ((globalThis as any).__bohuName ?? String)($2)')
    return text === code ? undefined : { code: text, map: null }
  },
})
function notices() {
  const { name, repository, commit } = JSON.parse(readFileSync(join(here, 'upstream.json'), 'utf8'))
  const parts = [`${name}\n${repository.replace(/\.git$/, '')}/tree/${commit}\n\n${readFileSync(join(top, 'LICENSE'), 'utf8').trim()}`]
  for (const [name, dir] of [...packages].sort(([a], [b]) => a < b ? -1 : 1)) {
    if (!existsSync(join(dir, 'package.json'))) continue
    const { version, license, repository, homepage } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f)), source = typeof repository === 'string' ? repository : repository?.url ?? homepage
    parts.push([`${name} ${version} · ${license ?? '未标明'}`, source && '源代码：' + source, file && '\n' + readFileSync(join(dir, file), 'utf8').trim()].filter(Boolean).join('\n'))
  }
  return '剪辑台使用了以下开源软件。\n\n' + parts.join('\n\n' + '-'.repeat(72) + '\n\n') + '\n'
}
export default {
  root: top, base: './', publicDir: false,
  plugins: [adapt(), {
    name: 'bohu-finish',
    closeBundle(this: { meta?: unknown }) {
      if (used.size !== patches.length) throw Error('有补丁没有用上：' + patches.filter((_, n) => !used.has(n)).map((p) => p[0]).join('、'))
      copyFileSync(join(here, 'env.js'), join(out, 'env.js'))
      writeFileSync(join(out, 'LICENSES.txt'), notices())
    },
  }, react(), tailwindcss()],
  resolve: { alias: { '@': join(top, 'src') }, dedupe: ['react', 'react-dom'] },
  worker: { format: 'es' as const, plugins: () => [adapt()] },
  build: { target: 'esnext', sourcemap: false, outDir: out, emptyOutDir: true, chunkSizeWarningLimit: 4000,
    rollupOptions: { input: { main: join(top, 'index.html') }, output: (base as any).build.rollupOptions.output } },
}
