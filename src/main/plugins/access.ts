import type { draftStore } from './drafts'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { basename, extname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import { csvDelimiter, isCsv, parseCsv } from '@core/csvTable'
import type { Manifest } from '@core/plugins'
import { DirectoryPages } from './pages'
import { replaceMarker, revision } from './marker'
import { pathWithin } from '../pathWithin'
import { streamFile } from '../streamFile'

const limit = 2 * 1024 * 1024
const media = new Map(Object.entries({
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg',
  wav: 'audio/wav', m4a: 'audio/mp4', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
}))

// Never accept a host path from the guest. Even paths inside a folder can't
// traverse hidden storage, Windows streams, symlinks or hard links.
export async function checkedPath(root: string, path: string) {
  if (!pathWithin(root, path) || path === root) throw Error('Outside workspace')
  let part = root
  for (const name of relative(root, path).split(sep)) {
    if (!name || name.startsWith('.') || /[\\:\0]/.test(name) || /[. ]$/.test(name)) throw Error('Invalid path')
    part = join(part, name)
    if ((await lstat(part)).isSymbolicLink()) throw Error('Linked path')
  }
  if (await realpath(part) !== part) throw Error('Redirected path')
  return part
}

async function openFile(path: string) {
  const before = await lstat(path)
  if (!before.isFile() || before.nlink !== 1) throw Error('Expected a regular file with a single link')
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const stat = await handle.stat()
    if (stat.dev !== before.dev || stat.ino !== before.ino || stat.nlink !== 1 || await realpath(path) !== path)
      throw Error('File changed')
    return { handle, size: stat.size }
  } catch (error) {
    await handle.close()
    throw error
  }
}

export async function previewBytes(root: string, path: string) {
  const { handle, size } = await openFile(await checkedPath(root, path))
  try {
    const bytes = new Uint8Array(Math.min(size, 256 * 1024))
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    return { bytes: bytes.subarray(0, bytesRead), size }
  } finally { await handle.close() }
}

export async function readText(path: string, maxBytes = limit) {
  const { handle, size } = await openFile(path)
  try {
    if (size > maxBytes) throw Error('Use the streaming URL for large files')
    const bytes = Buffer.alloc(size)
    const { bytesRead } = await handle.read(bytes, 0, size, 0)
    if (bytesRead !== size) throw Error('Incomplete file')
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } finally { await handle.close() }
}

export async function markerTitle(root: string, path: string, key: string) {
  const text = await readText(await checkedPath(root, path), 64 * 1024)
  const value = z.record(z.string(), z.unknown()).parse(JSON.parse(text))[key]
  return typeof value === 'string' ? value.trim().slice(0, 80) || undefined : undefined
}

async function readBody(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) throw Error('Empty body')
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const next = await reader.read()
    if (next.done) break
    length += next.value.length
    if (length > limit) {
      await reader.cancel()
      throw Error('Marker too large')
    }
    chunks.push(next.value)
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  z.record(z.string(), z.unknown()).parse(JSON.parse(text))
  return text
}

export function pluginAccess(root: string, target: string, manifest: Manifest, current: () => boolean,
  confirmSave: (path: string) => Promise<boolean>, drafts?: ReturnType<typeof draftStore>,
  changed: (dirty: boolean) => void = () => {}) {
  const marker = 'marker' in manifest.match ? manifest.match.marker : undefined
  const primary = marker ? join(target, marker) : target
  // Legacy clients pin their first read. New editors supply an immutable
  // revision from snapshot() and can reconcile later reads explicitly.
  let original: string | undefined
  const issued = new Set<string>()
  const pages = new DirectoryPages()
  function issue(text: string) {
    const hash = revision(text)
    if (issued.size >= 64) issued.delete(issued.values().next().value!)
    issued.add(hash)
    return hash
  }
  let saving = false
  async function scoped(name: string) {
    if (!name) return checkedPath(root, primary)
    if (!marker || name.length > 2048 || name.split('/').some(p => !p || p.startsWith('.') || /[\\:\0]/.test(p)))
      throw Error('Invalid resource')
    return checkedPath(root, join(target, name))
  }
  async function serve(request: Request): Promise<Response> {
    if (!current()) return new Response(null, { status: 410 })
    const { pathname, searchParams } = new URL(request.url)
    const name = searchParams.get('path') ?? ''
    try {
      if (pathname === '/draft' && drafts && manifest.writeMarker && marker && !name) {
        if (request.method === 'GET') {
          const draft = await drafts.read()
          if (current()) changed(!!draft)
          return Response.json(draft)
        }
        if (saving) return new Response(null, { status: 409 })
        if (request.method === 'DELETE') {
          await drafts.discard()
          if (current()) changed(false)
          return new Response(null, { status: 204 })
        }
        const base = searchParams.get('revision')
        if (request.method === 'POST' && base && issued.has(base)) {
          const value = z.record(z.string(), z.unknown()).parse(JSON.parse(await readBody(request)))
          if (!current() || saving) return new Response(null, { status: 410 })
          await drafts.write(base, value)
          if (current()) changed(true)
          return new Response(null, { status: 204 })
        }
      }
      if (request.method === 'GET') {
        if (pathname === '/stamp') {
          const path = marker && name === '/' ? await checkedPath(root, target) : await scoped(name)
          const st = await lstat(path, { bigint: true })
          return new Response([st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join('-'))
        }
        if (pathname === '/info') return Response.json({ name: basename(target), marker: marker ?? null })
        if (pathname === '/page' && marker) {
          return await pages.read(name ? await scoped(name) : await checkedPath(root, target), searchParams.get('cursor'))
        }
        if (pathname === '/list' && marker) {
          const path = name ? await scoped(name) : await checkedPath(root, target)
          const items = []
          for await (const item of await opendir(path)) {
            if (item.name.startsWith('.') || !(item.isDirectory() || item.isFile())) continue
            items.push({ name: item.name, kind: item.isDirectory() ? 'dir' : 'file' })
            if (items.length === 4096) break
          }
          return Response.json(items)
        }
        if (pathname === '/table' && !marker && !name && isCsv(target)) {
          const text = await readText(await scoped(''))
          if (text.length > 256 * 1024) throw Error('Table too large')
          // Bound the rectangular expansion of ragged input before padding rows.
          let width = 0
          const { headers, rows, warning } = parseCsv(text, csvDelimiter(target), (row, column) => {
            width = Math.max(width, column + 1)
            if ((row + 2) * width > 250000) throw Error('Too many table cells')
          })
          return Response.json({ headers, rows, warning })
        }
        if ((pathname === '/marker' || pathname === '/snapshot') && marker && !name) {
          const text = await readText(await scoped(''))
          let data
          try { data = z.record(z.string(), z.unknown()).parse(JSON.parse(text)) }
          catch { return new Response(null, { status: 422 }) }
          const hash = issue(text)
          if (pathname === '/snapshot') return Response.json({ value: data, revision: hash })
          original ??= hash
          return Response.json(data)
        }
        if (pathname === '/text') {
          const text = await readText(await scoped(name))
          if (!name && marker) original ??= issue(text)
          return new Response(text, { headers: { 'Content-Type': 'text/plain;charset=utf-8' } })
        }
        if (pathname === '/asset') {
          const path = await scoped(name)
          const { handle, size } = await openFile(path)
          const type = media.get(extname(path).slice(1).toLowerCase()) ?? 'application/octet-stream'
          const result = streamFile(request, handle, type, size)
          result.headers.set('X-Content-Type-Options', 'nosniff')
          return result
        }
      }
      if (request.method === 'POST' && pathname === '/save' && marker && manifest.writeMarker && !name) {
        const explicit = searchParams.get('revision')
        const expected = explicit ?? original
        if (saving || !expected || (explicit && !issued.has(expected))) return new Response(null, { status: 409 })
        saving = true
        try {
          const next = await readBody(request)
          if (!current()) return new Response(null, { status: 410 })
          const status = await replaceMarker(primary, expected, next, async () => readText(await scoped('')),
            current, () => confirmSave(primary))
          if (status !== 204) return new Response(null, { status })
          await drafts?.discard().catch(() => {})
          if (current()) changed(false)
          const hash = issue(next)
          if (!explicit) original = hash
          return new Response(null, { status, headers: { 'X-Revision': hash } })
        } finally { saving = false }
      }
    } catch { /* Do not expose native paths or system errors to a plugin. */ }
    return new Response(null, { status: 403 })
  }
  return Object.assign(serve, { close: () => pages.close() })
}
