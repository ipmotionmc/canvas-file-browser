import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginProgress } from '../src/core/plugins.ts'
import { downloadAmounts, sizeText } from '../src/core/updates.ts'
import { Arrivals } from '../src/main/plugins/arrivals.ts'

test('sizes and speeds as people read them', () => {
  assert.deepEqual([sizeText(1), sizeText(80_000), sizeText(20 * 1024 * 1024)], ['1 KB', '79 KB', '20.0 MB'])
  assert.deepEqual(downloadAmounts({ received: 30_000, total: 80_000, speed: 10_240 }), { size: '30 / 79 KB', speed: '10 KB/s', seconds: 5 })
})

test('a download says how far it is, when it stands still, when it is connected again, and when only the files are left', async t => {
  t.mock.method(console, 'warn', () => {})
  const data = Buffer.alloc(1_100_000, 'a'), dir = await fs.mkdtemp(join(tmpdir(), 'arrivals-')), part = 10_000
  let connections = 0
  const send = (res: ServerResponse, from: number, to: number, end: () => void) => { if (from >= to) return end(); res.write(data.subarray(from, from + part)); setTimeout(send, 20, res, from + part, to, end) }
  const server = createServer((req, res) => {
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0)
    res.writeHead(from ? 206 : 200, from ? { 'content-range': `bytes ${from}-${data.length - 1}/${data.length}` } : {})
    // The first one breaks in the middle, the second one stops for a while.
    if (++connections === 1) send(res, 0, 400_000, () => res.destroy())
    else send(res, from, 800_000, () => setTimeout(() => send(res, 800_000, data.length, () => res.end()), 4500))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(async () => { server.close(); server.closeAllConnections(); await fs.rm(dir, { recursive: true, force: true }) })
  const seen: PluginProgress[] = [], arrivals = new Arrivals(() => { const now = arrivals.get('one'); if (now) seen.push(now) }), began = Date.now()
  arrivals.expect('one', data.length)
  const pkg = { file: 'one.tgz', size: data.length, sha256: createHash('sha256').update(data).digest('hex') }
  await arrivals.fetch('one', `http://127.0.0.1:${(server.address() as { port: number }).port}/`, pkg, join(dir, 'one'), new AbortController().signal)
  const states = seen.map((s) => s.state).filter((s, i, all) => s !== all[i - 1])
  assert.deepEqual(states, ['waiting', 'downloading', 'retrying', 'downloading', 'still', 'downloading', 'unpacking'])
  assert.ok(seen.every((s, i) => !i || s.received >= seen[i - 1].received), 'it never goes back')
  assert.ok(seen.filter((s) => s.state !== 'downloading').every((s) => s.speed === 0), 'no old speed')
  const speed = Math.max(...seen.map((s) => s.speed))
  assert.ok(speed > 100_000 && speed < 600_000, 'about 450 KB/s, was ' + speed)
  assert.ok(seen.length <= (Date.now() - began) / 1000 * 4 + 7, 'a few times a second, was ' + seen.length)
  assert.deepEqual(seen.at(-1), { state: 'unpacking', progress: 100, received: data.length, total: data.length, speed: 0 })
  arrivals.over('one')
  assert.equal(arrivals.get('one'), undefined)
})
