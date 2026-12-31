#!/usr/bin/env node
// Stands in for a compiled program: a real process that keeps to the contract in docs/plugin-projects.md.
// `mode` beside it makes it misbehave: "mute" is never ready, "stubborn" does not leave, "broken" ends at once.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const { BOHU_TOKEN, BOHU_DATA, BOHU_LOCALE } = process.env, modeFile = new URL('mode', import.meta.url)
const mode = existsSync(modeFile) ? readFileSync(modeFile, 'utf8') : ''
if (mode === 'broken') { console.error('数据库打不开'); process.exit(4) }
/** The other half of the contract: what a conversation asks for. Each change keeps the text before it. */
const kept = new Map(), receipts = JSON.parse(readFileSync(new URL('../agent/receipts.json', import.meta.url), 'utf8'))
async function agent(req, res, name, file) {
  let text = ''
  for await (const part of req) text += part
  const { input = {}, confirmed, id } = JSON.parse(text), now = existsSync(file) ? readFileSync(file, 'utf8') : '', lines = now.split('\n').filter(Boolean)
  const write = (next, what) => { const key = 'c' + (kept.size + 1); writeFileSync(file, next); kept.set(key, { before: now, after: next }); return { id: key, text: what } }
  if (name === 'list') return answer(res, { value: lines, note: lines.length + ' 行' })
  if (name === 'receipt') return answer(res, { value: ['盒饭'], note: '2 张', images: receipts })
  if (name === 'add') return answer(res, { value: input.lines.length, change: write([...lines, ...input.lines].join('\n') + '\n', '加了 ' + input.lines.length + ' 行') })
  if (name === 'remove') {
    const found = lines.filter(l => input.lines.includes(l)), token = createHash('sha256').update(now + found.join()).digest('hex')
    if (!found.length) return answer(res, { error: { message: '没有这些账目' } }, 404)
    if (confirmed !== token) return answer(res, { confirm: { token, title: `删除 ${found.length} 行？`, detail: found.join('\n'), action: `删除 ${found.length} 行` } })
    return answer(res, { value: null, change: write(lines.filter(l => !found.includes(l)).join('\n') + '\n', '删了 ' + found.length + ' 行') })
  }
  if (name === 'undo') {
    const change = kept.get(id)
    if (change?.after !== now) return answer(res, { error: { message: '后来又改过，不能撤销' } }, 409)
    return answer(res, { change: write(change.before, '撤销') })
  }
  return answer(res, { error: { message: '没有这个工具' } }, 404)
}
let received = 0, sent = 0, open = 0
const answer = (res, value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)) }
const server = createServer((req, res) => {
  if (req.headers['x-bohu-token'] !== BOHU_TOKEN) return answer(res, null, 403)
  const url = new URL(req.url, 'http://x'), decoded = (name) => req.headers[name] && decodeURIComponent(req.headers[name])
  if (url.pathname.startsWith('/bohu/agent/') && req.method === 'POST') return void agent(req, res, url.pathname.slice(12), decoded('x-bohu-file'))
  switch (url.pathname) {
    case '/who': return answer(res, { from: req.headers['x-bohu-from'], user: req.headers['x-bohu-user'], called: decoded('x-bohu-user-name'), pid: process.pid, method: req.method, url: req.url, project: decoded('x-bohu-project'), file: decoded('x-bohu-file'), device: req.headers['x-bohu-device'], headers: req.headers, env: Object.keys(process.env), locale: BOHU_LOCALE })
    // Says how much has arrived so far, also while it is still coming in.
    case '/upload': {
      const hash = createHash('sha256')
      received = 0
      req.on('data', (part) => { received += part.length; hash.update(part) }).on('end', () => answer(res, { size: received, hash: hash.digest('hex') }))
      return
    }
    case '/counts': return answer(res, { received, sent, open })
    case '/big': {
      const size = Number(url.searchParams.get('size')), part = Buffer.alloc(64 * 1024, 7)
      sent = 0
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'X-Total': 'all of it', 'Set-Cookie': 'bohu_phone=stolen; Path=/', 'Access-Control-Allow-Origin': 'https://evil.test' })
      const more = () => { while (sent < size && !res.destroyed) { const next = part.subarray(0, Math.min(part.length, size - sent)); sent += next.length; if (!res.write(next)) return res.once('drain', more) } res.end() }
      return more()
    }
    case '/range': {
      const all = Buffer.from('0123456789'), [, from, to] = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '') ?? []
      if (!from) return res.writeHead(200, { 'Accept-Ranges': 'bytes' }).end(all)
      return res.writeHead(206, { 'Content-Range': `bytes ${from}-${to}/10` }).end(all.subarray(+from, +to + 1))
    }
    case '/events': {
      open++
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      let n = 0
      const tick = () => res.write(`data: ${++n}\n\n`), timer = setInterval(tick, 100)
      tick()
      return res.once('close', () => { clearInterval(timer); open-- })
    }
    case '/picture': return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>')
    case '/moved': return res.writeHead(302, { Location: '/who' }).end()
    case '/crash': return process.exit(3)
    default: return answer(res, { error: 'not found' }, 404)
  }
})
// Just enough of a WebSocket to say everything back.
server.on('upgrade', (req, socket) => {
  if (req.headers['x-bohu-token'] !== BOHU_TOKEN) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
    createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n')
  const say = (text) => { const data = Buffer.from(text), head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]); socket.write(Buffer.concat([head, data])) }
  open++
  say('project ' + decodeURIComponent(req.headers['x-bohu-project'] ?? ''))
  let rest = Buffer.alloc(0)
  socket.on('data', (data) => {
    rest = Buffer.concat([rest, data])
    for (;;) {
      if (rest.length < 6) return
      let size = rest[1] & 127, at = 2
      if (size === 126) { size = rest.readUInt16BE(2); at = 4 }
      if (rest.length < at + 4 + size) return
      const mask = rest.subarray(at, at + 4), text = Buffer.from(rest.subarray(at + 4, at + 4 + size)).map((b, i) => b ^ mask[i % 4]), kind = rest[0] & 15
      rest = rest.subarray(at + 4 + size)
      if (kind === 8) return socket.end()
      if (kind === 1) say('echo ' + text)
    }
  }).on('error', () => {}).once('close', () => { open-- })
})
if (mode !== 'mute') server.listen(0, '127.0.0.1', () => { console.log('opening the books'); console.log('BOHU_READY ' + JSON.stringify({ port: server.address().port })) })
else setInterval(() => {}, 1000)
process.stdin.resume().on('end', () => {
  if (mode === 'stubborn') return
  writeFileSync(join(BOHU_DATA, 'saved'), String(process.pid))
  process.exit(0)
})
