// What publishing a plugin works out by itself, without storage or keys, so tests can run it.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { newer } from '../../src/core/macRelease.ts'
import { parseCatalog } from '../../src/main/plugins/catalog.ts'

const field = (text, length) => { const bytes = Buffer.alloc(length); if (Buffer.from(text).copy(bytes) < Buffer.byteLength(text)) throw Error('Too long for an archive: ' + text); return bytes }
const octal = (n, length) => field(n.toString(8).padStart(length - 1, '0'), length)
function header(name, size) {
  // A long path is split at a folder between the two fields the format has for it.
  let at = 0
  if (Buffer.byteLength(name) > 100) {
    at = [...name.matchAll(/\//g)].map(m => m.index).find(i => Buffer.byteLength(name.slice(i + 1)) <= 100) ?? 0
    if (!at) throw Error('Path is too long: ' + name)
  }
  const block = Buffer.concat([field(at ? name.slice(at + 1) : name, 100), octal(0o644, 8), octal(0, 8), octal(0, 8), octal(size, 12), octal(0, 12), Buffer.from('        0'),
    Buffer.alloc(100), Buffer.from('ustar\x0000'), Buffer.alloc(80), field(at ? name.slice(0, at) : '', 155), Buffer.alloc(12)])
  field(block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 8).copy(block, 148)
  return block
}
/** The files of a folder below `id/`. The same files always give the same archive, so an interrupted publish can go on. */
export function pack(dir, id) {
  const blocks = []
  const walk = path => {
    for (const item of readdirSync(join(dir, path), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      if (item.name.startsWith('.')) continue
      const at = path ? path + '/' + item.name : item.name
      if (item.isDirectory()) { walk(at); continue }
      if (!item.isFile()) throw Error('A plugin cannot contain links: ' + at)
      const data = readFileSync(join(dir, at))
      blocks.push(header(id + '/' + at, data.length), data, Buffer.alloc((512 - data.length % 512) % 512))
    }
  }
  walk('')
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]), { level: 9 })
}

const empty = { kind: 'bohu-plugins', serial: 0, plugins: {} }
/** The list with one more version. A published version is never given other files. */
export function withRelease(current, id, release) {
  const list = current?.plugins[id] ?? [], same = list.find(r => r.version === release.version)
  if (same) {
    if (same.content !== release.content) throw Error(id + ' ' + release.version + ' is published with other files. Raise the version in plugin.json.')
    return current
  }
  if (list[0] && !newer(release.version, list[0].version)) throw Error(id + ' ' + list[0].version + ' is already published. Raise the version in plugin.json.')
  const base = current ?? empty
  return parseCatalog({ ...base, serial: base.serial + 1, plugins: { ...base.plugins, [id]: [release, ...list].slice(0, 10) } })
}
/** The list without a version. Clients go back to the one before. Without one the plugin does not run until there is another. */
export function withoutRelease(current, id, version) {
  const list = current?.plugins[id] ?? []
  if (!list.some(r => r.version === version)) throw Error(id + ' ' + version + ' is not published')
  return parseCatalog({ ...current, serial: current.serial + 1, plugins: { ...current.plugins, [id]: list.filter(r => r.version !== version) } })
}
