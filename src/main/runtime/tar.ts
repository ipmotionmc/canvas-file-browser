import { promises as fs } from 'node:fs'
import { createGunzip } from 'node:zlib'
import { dirname, join, posix } from 'node:path'
import type { Readable } from 'node:stream'

const BLOCK = 512

/** Keeps the part of a path under `root`, or undefined for anything outside it or unsafe. */
export function insideRoot(name: string, root: string) {
  if (!name.startsWith(root)) return
  const rest = name.slice(root.length).replace(/\/+$/, '')
  if (!rest || rest.startsWith('/') || rest.includes('\\') || rest.includes('\0')) return
  const clean = posix.normalize(rest)
  if (clean !== rest || clean.split('/').some(part => part === '..' || part === '.' || !part)) return
  return clean
}

const text = (header: Buffer, start: number, length: number) => {
  const end = header.indexOf(0, start)
  return header.toString('utf8', start, end < 0 || end > start + length ? start + length : end)
}
const octal = (header: Buffer, start: number, length: number) => {
  const value = text(header, start, length).trim()
  if (!/^[0-7]*$/.test(value)) throw Error('Invalid archive header')
  return value ? parseInt(value, 8) : 0
}
function checksum(header: Buffer) {
  let sum = 0
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : header[i]
  return sum === octal(header, 148, 8)
}
function paxPath(data: Buffer) {
  let path: string | undefined
  for (let at = 0; at < data.length;) {
    const space = data.indexOf(32, at)
    const length = parseInt(data.toString('utf8', at, space), 10)
    if (space < 0 || !(length > 0)) throw Error('Invalid archive header')
    const record = data.toString('utf8', space + 1, at + length - 1)
    if (record.startsWith('path=')) path = record.slice(5)
    at += length
  }
  return path
}

/**
 * Unpacks the regular files and folders of a gzip tar archive that sit under `root` into `dest`.
 * Links, devices and anything that would land outside `dest` are refused. Returns the files written.
 */
export async function extractTgz(source: Readable, dest: string, root: string, executable: (path: string) => boolean) {
  const stream = source.pipe(createGunzip())
  let buf: Buffer = Buffer.alloc(0)
  let entry: { remaining: number; padding: number; handle?: fs.FileHandle; path?: string; pax?: Buffer[] } | undefined
  let nextPath: string | undefined
  let ended = false
  const written: string[] = []
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
      for (;;) {
        if (entry) {
          const n = Math.min(entry.remaining, buf.length)
          if (n) {
            const part = buf.subarray(0, n)
            if (entry.handle) await entry.handle.write(part)
            else entry.pax?.push(Buffer.from(part))
            entry.remaining -= n
            buf = buf.subarray(n)
          }
          if (entry.remaining) break
          if (buf.length < entry.padding) break
          buf = buf.subarray(entry.padding)
          if (entry.handle) {
            await entry.handle.close()
            if (entry.path && executable(entry.path) && process.platform !== 'win32') await fs.chmod(join(dest, entry.path), 0o755)
          }
          if (entry.pax) nextPath = paxPath(Buffer.concat(entry.pax))
          entry = undefined
        }
        if (ended || buf.length < BLOCK) break
        const header = buf.subarray(0, BLOCK)
        buf = buf.subarray(BLOCK)
        if (header.every(byte => byte === 0)) { ended = true; break }
        if (!checksum(header)) throw Error('Damaged archive')
        const size = octal(header, 124, 12)
        const type = String.fromCharCode(header[156] || 48)
        const prefix = header.toString('utf8', 257, 262) === 'ustar' ? text(header, 345, 155) : ''
        const name = nextPath ?? (prefix ? prefix + '/' : '') + text(header, 0, 100)
        nextPath = undefined
        const padding = (BLOCK - size % BLOCK) % BLOCK
        if (type === 'x') { entry = { remaining: size, padding, pax: [] }; continue }
        if (type === 'g') { entry = { remaining: size, padding }; continue }
        const path = insideRoot(name, root)
        if (type === '5') {
          if (path) await fs.mkdir(join(dest, path), { recursive: true })
          entry = { remaining: size, padding }
          continue
        }
        if (type !== '0') {
          if (path) throw Error('Unsupported archive entry ' + name)
          entry = { remaining: size, padding }
          continue
        }
        if (!path) { entry = { remaining: size, padding }; continue }
        await fs.mkdir(dirname(join(dest, path)), { recursive: true })
        entry = { remaining: size, padding, path, handle: await fs.open(join(dest, path), 'wx', 0o644) }
        written.push(path)
      }
    }
    if (entry || !ended) throw Error('Archive ended early')
    return written
  } finally {
    await entry?.handle?.close().catch(() => {})
  }
}
