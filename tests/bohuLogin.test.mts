import assert from 'node:assert/strict'
import { giftStyle, grantsFrom } from '../src/core/bohuAccount.ts'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { BohuLogin } from '../src/core/bohuAccount.ts'
import { bohu } from '../src/main/agents/bohuAccount.ts'

// A stand-in for the website: trades one code, only for the verifier that matches the address.
let challenge = '', dir = ''
const site = createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  const send = (status: number, data: unknown) => res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' }).end(JSON.stringify(data))
  if (req.url === '/device/token') {
    const data = JSON.parse(body)
    return createHash('sha256').update(data.code_verifier).digest('base64url') === challenge && data.code === 'once' ? send(200, { token: 'token' }) : send(400, { error: { message: '授权码无效' } })
  }
  if (req.url === '/device/me?units=space') return send(200, { user: { name: '小唐', email: 'tang@example.test' }, wallet: null, space: { used: 5, limit: 1024 }, gift: { state: 'new' }, records: [
    { id: 'g3', amount: 1024, unit: 'space', kind: 'gift', title: '扩容', created_at: 1765000000000, read_at: 1, expires_at: null, expired: false },
    { id: 'g1', amount: 500000, unit: 'token', kind: 'signup', title: 'Token 大礼包', created_at: 1766000000000, read_at: 1766000100000, expires_at: null, expired: false },
    { id: 'g2', amount: 2000, unit: 'media', kind: 'gift', title: '春节媒体积分', created_at: 1766900000000, read_at: null, expires_at: 1769500000000, expired: false },
    { id: 'bad', amount: 'lots', unit: 'token', kind: 'gift', title: 'x', created_at: 1 },
  ] })
  send(200, {})
})
const vault = { isEncryptionAvailable: () => true, encryptString: (text: string) => Buffer.from(text), decryptString: (data: Buffer) => data.toString() }
const calls: Record<string, () => unknown> = {}
let said: BohuLogin[] = [], opened: string[] = []

async function start(open: (url: string) => Promise<void>) {
  said = []; opened = []
  await bohu.configure(dir, vault, (channel, data) => { if (channel === 'account:browser') said.push(data as BohuLogin) }, (url) => { opened.push(url); return open(url) })
  const done = bohu.browserLogin()
  done.catch(() => {})
  while (!said.length) await new Promise((resolve) => setTimeout(resolve, 5))
  await new Promise((resolve) => setTimeout(resolve, 5))
  const url = new URL(said[0]!.url)
  challenge = url.searchParams.get('code_challenge')!
  return { done, back: (code: string) => fetch(`${url.searchParams.get('redirect_uri')}?state=${url.searchParams.get('state')}&code=${code}`, { headers: { Connection: 'close' } }) }
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bohu-login-'))
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve))
  process.env.CANVAS_ACCOUNT_URL = `http://127.0.0.1:${(site.address() as { port: number }).port}`
  process.env.CANVAS_ACCOUNT_PAGE = 'https://site.test/account/'
  bohu.register({ handle: (channel: string, run: () => unknown) => { calls[channel] = run } } as never)
})
after(async () => { site.close(); await rm(dir, { recursive: true, force: true }) })

test('a browser that never answers leaves the address, and opening it by hand signs in', async () => {
  const { done, back } = await start(() => new Promise(() => {}))
  assert.deepEqual(said, [{ url: opened[0], failed: false }])
  assert.ok(opened[0]!.startsWith('https://site.test/account/?client=desktop&'))
  await back('once')
  assert.equal((await done).user?.name, '小唐')
  await bohu.logout()
})

test('a browser that cannot be opened is said, and the sign-in still waits', async () => {
  const { done, back } = await start(() => Promise.reject(new Error('no browser')))
  assert.deepEqual(said.map((one) => one.failed), [false, true])
  await back('once')
  assert.equal((await done).signedIn, true)
  await bohu.logout()
})

test('opening again uses the same address, and nothing once the sign-in ended', async () => {
  const { done } = await start(async () => {})
  await calls['account:reopenLogin']!()
  assert.equal(opened.length, 2)
  assert.equal(opened[0], opened[1])
  calls['account:cancelLogin']!()
  await assert.rejects(done, /已取消登录/)
  await calls['account:reopenLogin']!()
  assert.equal(opened.length, 2)
})

test('a code the website refuses is an error', async () => {
  const { done, back } = await start(async () => {})
  await back('wrong')
  await assert.rejects(done, /授权码无效/)
})

test('the account lists what it received, newest first, and opens its account center in the browser', async () => {
  const { done, back } = await start(async () => {})
  await back('once')
  await done
  const status = await bohu.status(true)
  assert.deepEqual(status.grants?.map(g => [g.id, g.unit, g.read, g.expiresAt]), [['g2', 'media', false, 1769500000000], ['g1', 'token', true, undefined], ['g3', 'space', true, undefined]])
  assert.deepEqual(status.space, { used: 5, limit: 1024 })
  assert.equal(status.grants?.[1].title, 'Token 大礼包')
  assert.deepEqual(grantsFrom([{ id: 'n', amount: 1, kind: 'purchase', created_at: 2 }])[0], { id: 'n', amount: 1, unit: 'token', kind: 'purchase', title: '购买', createdAt: 2, read: false })
  assert.deepEqual(grantsFrom(null), [])
  opened = []
  await calls['account:openCenter']!()
  assert.deepEqual(opened, ['https://site.test/account/'])
  await bohu.logout()
})

test('each kind of gift has its own card, and the site can choose another', () => {
  const at = (kind: string, createdAt: number, style?: string) => grantsFrom([{ id: kind + createdAt, amount: 1, kind, created_at: createdAt, ...(style && { style }) }])[0]!
  assert.equal(giftStyle([at('signup', 1)]), 'night')
  assert.equal(giftStyle([at('gift', 1)]), 'festive')
  assert.equal(giftStyle([at('compensation', 1)]), 'jade')
  assert.equal(giftStyle([at('purchase', 1)]), 'ink')
  assert.equal(giftStyle([at('adjustment', 1)]), 'blossom')
  assert.equal(giftStyle([at('gift', 1, 'jade')]), 'jade', 'the site chose')
  assert.equal(at('gift', 1, 'neon').style, undefined, 'an unknown look is ignored')
  assert.equal(giftStyle([at('signup', 1), at('purchase', 2)]), 'ink', 'the newest gift decides')
  assert.equal(giftStyle([]), 'night')
})
