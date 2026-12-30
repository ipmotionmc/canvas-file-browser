// npm run plugins:add -- <folder> [--platform win32-x64]
// Plugins of ours that bring a native program are built elsewhere and are too large for this repository. This puts a built
// one where the next build of the application picks it up. It holds the program of one system only, by default this one.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const place = target => join(fileURLToPath(new URL('../.cache/plugins', import.meta.url)), target)
const here = process.platform + '-' + process.arch
const manifestOf = dir => JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8'))

/** Copies a built plugin without hidden files and without what is only there for other systems. */
export function addServerPlugin(folder, target = here) {
  const { id, server } = manifestOf(folder), own = server?.run?.[target]
  if (!own || !existsSync(join(folder, own))) throw Error(`${id} 里没有 ${target} 的程序`)
  const others = Object.values(server.run).filter(path => path !== own).map(path => own.startsWith(dirname(path) + '/') || dirname(path) === '.' ? path : dirname(path))
  const to = join(place(target), id)
  rmSync(to, { recursive: true, force: true })
  mkdirSync(dirname(to), { recursive: true })
  cpSync(folder, to, { recursive: true, dereference: true, filter: from => { const at = relative(folder, from).split(sep).join('/'); return !at || !basename(from).startsWith('.') && !others.includes(at) } })
  return to
}
/** For a build: everything added for this system. Without any there is no folder. @returns their programs */
export function copyServerPlugins(to, target = here) {
  rmSync(to, { recursive: true, force: true })
  if (!existsSync(place(target))) return []
  return readdirSync(place(target)).filter(id => !id.startsWith('.')).map(id => {
    cpSync(join(place(target), id), join(to, id), { recursive: true })
    const program = join(to, id, manifestOf(join(to, id)).server.run[target])
    chmodSync(program, 0o755)
    return program
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals: [folder, ...rest] } = parseArgs({ allowPositionals: true, options: { platform: { type: 'string' }, into: { type: 'string' } } })
  if (values.into) { copyServerPlugins(resolve(values.into)); process.exit() }
  if (!folder || rest.length) throw Error('Usage: plugins:add -- <folder> [--platform darwin-arm64]')
  const { lintManifest } = await import('../src/core/plugins.ts'), dir = resolve(folder)
  const { manifest, problems } = lintManifest(manifestOf(dir), path => existsSync(join(dir, path)))
  if (problems.length) throw Error('plugin.json：' + problems.join('；'))
  console.log('已加入 ' + manifest.name + ' ' + manifest.version + '，下次构建时带上\n' + addServerPlugin(dir, values.platform))
}
