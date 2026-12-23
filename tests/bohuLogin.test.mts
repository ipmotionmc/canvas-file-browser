import assert from 'node:assert/strict'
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
  if (req.url === '/device/me') return send(200, { user: { name: '小唐', email: 'tang@example.test' }, wallet: null, gift: { state: 'none' } })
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
