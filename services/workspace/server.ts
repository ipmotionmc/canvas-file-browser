import { SearchIndex } from '@core/searchIndex'
import { WorkspaceThumbnails } from './thumbnails'
import { thumbnailEdges, type ThumbnailEdge } from '@core/thumbnail'
import type { MediaObjects } from './objects'
import { seedSchema } from '@core/seed'
import { pipeline } from 'node:stream/promises'
import { streamDirectory } from './directoryStream'
import { CreativeAgent } from './creativeAgent'
import type { Planner } from './planner'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { WorkspaceMedia, type WorkspaceMediaOptions } from './media'
import { Storage, openStore } from './storage'
import { MAX_UPLOAD, type CloudApi } from '@core/cloud'

const routes = new Set<keyof CloudApi>([
  'projectJobs',
  'root',
  'list',
  'listPage',
  'canvasOverview',
  'canvasFiles',
  'canvasPosition',
  'changesSince',
  'readBranch',
  'resolve',
  'locate',
  'complete',
  'mkdir',
  'createFile',
  'move',
  'rename',
  'rmdirEmpty',
  'trash',
  'removed',
  'restore',
  'paste',
  'readLayout',
  'saveLayouts',
  'readCsv',
  'editCsv',
  'saveSchema',
  'attachments',
  'notes',
  'addNote',
  'conversations',
  'messages',
  'saveMessage',
  'saveSeed',
  'updateSeed',
  'attachSeed',
  'mediaHistory',
  'version',
])
const types: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
}
const digest = (key: string) => createHash('sha256').update(key).digest()
async function read(req: IncomingMessage, limit: number) {
  const parts: Buffer[] = []
  let bytes = 0
  for await (const part of req) {
    bytes += part.length
    if (bytes > limit) throw Error('上传内容过大')
    parts.push(part)
  }
  return Buffer.concat(parts)
}
async function serveFile(
  store: Storage,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  download: boolean
) {
  const entry = store.resolve(path).entry
  if (entry?.kind !== 'file') {
    res.writeHead(404).end()
    return
  }
  const size = entry.size
  let start = 0,
    end = size - 1
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
  res.setHeader('Accept-Ranges', 'bytes')
  if (req.headers.range) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
    if (range && range[1]) {
      start = Number(range[1])
      if (range[2]) end = Math.min(Number(range[2]), end)
    } else if (range && range[2]) start = Math.max(0, size - Number(range[2]))
    else start = size
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end()
      return
    }
    res.statusCode = 206
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
  }
  const stream = size ? await store.objectStream(entry, start, end).catch(() => {
    res.removeHeader('Content-Range')
    res.writeHead(503).end()
    return null
  }) : null
  if (res.writableEnded) return
  if (res.destroyed) { stream?.destroy(); return }
  if (download)
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(entry.name))
  res.setHeader('Content-Type', types[extname(path).toLowerCase()] ?? 'application/octet-stream')
  res.setHeader('Content-Length', end - start + 1)
  if (stream) return pipeline(stream, res)
  res.end(size ? store.content(path, start, end - start + 1) : Buffer.alloc(0))
}
export interface Options {
  file: string
  publicDir: string
  accounts: Record<string, string>
  secure?: boolean
  local?: boolean
  objects?: MediaObjects
  media?: WorkspaceMediaOptions
  planner?: Planner
}
export function workspaceService({
  file,
  publicDir,
  accounts,
  secure,
  local = false,
  media,
  objects,
  planner,
}: Options) {
  if (!accounts || typeof accounts !== 'object' || Array.isArray(accounts))
    throw Error('WORKSPACE_ACCOUNTS 必须是账号与密钥的映射')
  const users = Object.entries(accounts)
  if (
    (local ? users.length !== 0 : !users.length) ||
    users.some(
      ([id, key]) =>
        !/^[a-zA-Z0-9_-]{1,64}$/.test(id) ||
        typeof key !== 'string' ||
        key.trim().length < 16 ||
        Buffer.byteLength(key) > 1024
    ) ||
    new Set(Object.values(accounts)).size !== users.length
  )
    throw Error('需配置 WORKSPACE_ACCOUNTS，每个账号应使用独立的至少 16 位访问密钥')
  const searches = new SearchIndex()
  const db = openStore(file)
  const thumbnails = new WorkspaceThumbnails(file)
  const generation = media && new WorkspaceMedia(db, media, objects)
  generation?.recover()
  const agent = local && planner ? new CreativeAgent(db, planner, generation) : undefined
  const sessions = new Map<string, { id: string; expires: number }>()
  const failures = new Map<string, number>()
  const gc = setInterval(() => {
    for (const [token, s] of sessions) if (s.expires < Date.now()) sessions.delete(token)
    failures.clear()
  }, 60_000).unref()
  const server = createServer(async (req, res) => {
    const json = (value: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    try {
      if (local) {
        const host = '127.0.0.1:' + req.socket.localPort
        if (
          req.socket.remoteAddress !== '127.0.0.1' ||
          req.socket.localAddress !== '127.0.0.1' ||
          req.headers.host !== host ||
          (req.headers.origin && req.headers.origin !== 'http://' + host) ||
          req.headers.forwarded ||
          req.headers['x-forwarded-for'] ||
          req.headers['x-forwarded-host']
        )
          return json(null, 403)
      }
      const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost')
      if (!pathname.startsWith('/api/')) {
        const asset = pathname === '/' ? '/index.html' : pathname
        if (asset !== '/index.html' && !/^\/assets\/[\w.-]+\.(?:js|css|woff2|svg)$/.test(asset))
          return json(null, 404)
        const data = await readFile(join(publicDir, asset)).catch(() => null)
        if (!data) return json(null, 404)
        const mime: Record<string, string> = {
          '.html': 'text/html; charset=utf-8',
          '.css': 'text/css',
          '.js': 'text/javascript',
          '.woff2': 'font/woff2',
          '.svg': 'image/svg+xml',
        }
        res.setHeader('Content-Type', mime[extname(asset)])
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
        )
        res.end(data)
        return
      }
      const op = pathname.slice(5)
      if (op === 'health') return json({ ok: true })
      if (
        op === 'content' || op === 'thumbnail' || op === 'snapshot' || op === 'creativeEvents'
          ? req.method !== 'GET'
          : req.method !== 'POST' || req.headers['x-workspace'] !== '1'
      )
        return json(null, 403)
      const token = req.headers.cookie?.match(/(?:^|;\s*)workspace=([a-f0-9]+)/)?.[1] ?? ''
      const cookie = (value: string) =>
        res.setHeader(
          'Set-Cookie',
          'workspace=' +
            value +
            '; Path=/api; HttpOnly; SameSite=Strict; Max-Age=' +
            (value ? 43200 : 0) +
            (secure ? '; Secure' : '')
        )
      if (op === 'logout') {
        sessions.delete(token)
        cookie('')
        return json(null)
      }
      if (op === 'login') {
        const addr = req.socket.remoteAddress ?? ''
        const attempts = failures.get(addr) ?? 0
        if (attempts >= 25) return json({ error: '尝试过多，请稍后再试' }, 429)
        const key = digest((await read(req, 1024)).toString())
        const user = users.find(([, s]) => timingSafeEqual(digest(s), key))
        if (!user) {
          failures.set(addr, attempts + 1)
          return json({ error: '访问密钥无效' }, 401)
        }
        const fresh = randomBytes(32).toString('hex')
        sessions.delete(token)
        sessions.set(fresh, { id: user[0], expires: Date.now() + 43200000 })
        cookie(fresh)
        return json({ id: user[0] })
      }
      const session = local ? { id: 'preview', expires: Infinity } : sessions.get(token)
      if (!session || session.expires <= Date.now()) return json({ error: '请登录工作区' }, 401)
      if (op === 'session') return json({ id: session.id, local })
      const store = new Storage(db, session.id, objects)
      if (op === 'searchProject') {
        const request = JSON.parse((await read(req, 128 * 1024)).toString())
        return json(await searches.page(session.id, request, store.searchSource()))
      }
      if (op === 'snapshot') {
        const data = store.snapshot(searchParams.get('id') ?? '', Number(searchParams.get('index')))
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
        res.setHeader('Content-Type', types[extname(data.name).toLowerCase()] ?? 'application/octet-stream')
        res.end(data.bytes)
        return
      }
      if (op === 'root') res.setHeader('X-Workspace-Thumbnails', '1')
      if (op === 'thumbnail') {
        const size = Number(searchParams.get('edge')) as ThumbnailEdge
        if (!thumbnailEdges.includes(size)) return json(null, 400)
        const entry = store.locate(searchParams.get('entry') ?? '')
        if (!entry || entry.kind !== 'file' || String(entry.mtime) !== searchParams.get('mtime') ||
            String(entry.size) !== searchParams.get('size')) return json(null, 404)
        const data = await thumbnails.get(store, session.id, entry, size)
        if (data === 'busy') return res.writeHead(503, { 'Retry-After':'1' }).end()
        if (!data) return res.writeHead(204).end()
        res.writeHead(200, { 'Content-Type':'image/jpeg', 'Content-Length':data.length })
        res.end(data)
        return
      }
      if (op === 'content') {
        const entryId = searchParams.get('entry')
        const path = entryId ? store.locate(entryId)?.path : searchParams.get('path')
        if (!path) return json(null, 404)
        await serveFile(store, path, req, res, searchParams.has('download'))
        return
      }
      if (op === 'listStream') {
        const args = JSON.parse((await read(req, 32 * 1024)).toString())
        if (!Array.isArray(args) || args.length !== 1) return json(null, 400)
        await streamDirectory(store, args[0], req, res)
        return
      }
      if (op === 'upload') {
        const bytes = await read(req, MAX_UPLOAD)
        return json(await store.ingest(searchParams.get('dir') ?? '', searchParams.get('name') ?? '', bytes), 201)
      }
      if (op === 'creativeEvents') {
        if (!agent) return json(null, 403)
        // Local-only invalidation stream. The client reads persisted state on
        // connect/reconnect, so a closed tab never interrupts the worker.
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
        const changed = () => res.write('data: change\n\n')
        const unsubscribe = agent.subscribe(changed)
        const ping = setInterval(() => res.write(': ping\n\n'), 15000).unref()
        res.once('close', () => {
          clearInterval(ping)
          unsubscribe()
        })
        changed()
        return
      }
      if (op === 'agentAvailable') return json(!!agent)
      if (op === 'creativeTurn' || op === 'stopCreativeTurn') {
        if (!agent) return json({ error: '本机创作 Agent 未启用' }, 403)
        const args = JSON.parse((await read(req, 128 * 1024)).toString())
        if (!Array.isArray(args)) return json(null, 400)
        if (op === 'creativeTurn') return json(agent.send(store, args))
        agent.stop(args[0])
        return json(null)
      }
      if (op === 'mediaCapabilities')
        return json(generation?.capabilities() ?? { image: false, video: false, references: false })
      if (!routes.has(op as keyof CloudApi) && op !== 'submitSeed' && op !== 'resumeSeed')
        return json(null, 404)
      const args = JSON.parse((await read(req, 4 * 1024 * 1024)).toString())
      if (!Array.isArray(args) || args.length > 4) return json(null, 400)
      if (op === 'submitSeed' || op === 'resumeSeed') {
        if (!generation) return json({ error: '生成服务尚未启用' }, 409)
        if (op === 'resumeSeed') {
          generation.resume(store, args[0])
          return json(null)
        }
        if (args.length !== 2 || typeof args[0] !== 'string') return json({ error: '生成参数无效' }, 400)
        return json(await generation.submit(store, args[0], args[1]))
      }
      if (op === 'rename' || op === 'move') {
        const [path, dest, name] = args
        if (typeof dest !== 'string') throw Error('缺少目标名称或目录')
        return json(op === 'rename'
          ? await store.moveForApi(path, undefined, dest)
          : await store.moveForApi(path, dest, name))
      }
      if (op === 'attachSeed') {
        const seed = seedSchema.parse(args[1])
        store.attachSeed(args[0], seed, await store.prepareReferences(args[0], seed))
        return json(null)
      }
      const method = store[op as keyof CloudApi]
      json(Reflect.apply(method, store, args) ?? null)
    } catch (error) {
      if (res.headersSent) {
        res.destroy()
        return
      }
      const message =
        error instanceof Error && !('code' in error) && /[\u4e00-\u9fff]/.test(error.message)
          ? error.message
          : '请求无效或读写失败'
      json({ error: message }, 400)
    }
  })
  server.on('close', () => {
    clearInterval(gc)
    const close = () => { db.close(); objects?.close?.() }
    void Promise.allSettled([thumbnails.close(), agent?.settle(), generation?.settle()]).then(close)
  })
  return server
}
