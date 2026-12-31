import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { guestChannels, phoneChannels } from '../src/core/phone.ts'
import { lintManifest, pointsOf, type PluginInfo, type PluginPage } from '../src/core/plugins.ts'
import type { Caller } from '../src/main/host.ts'
import { PluginService } from '../src/main/plugins/service.ts'

const state = 'a-state-that-is-long'
const notes = { id: 'notes', name: '云笔记', version: '0.1.0', api: 1, app: { entry: 'index.html' }, signIn: ['https://notes.test'],
  projects: [{ id: 'book', title: '云端笔记', entry: 'index.html', files: ['*.note'], create: '云端笔记', pick: 'pick.html' }] }
async function setup(t: TestContext, manifest: object = notes, files: Record<string, string> = {}) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'plugin-sign-in-'))), userData = join(dir, 'data'), place = join(userData, 'plugins/notes')
  await fs.mkdir(place, { recursive: true })
  await fs.writeFile(join(place, 'plugin.json'), JSON.stringify(manifest))
  for (const page of ['index.html', 'pick.html']) await fs.writeFile(join(place, page), '<script src="bohu.js"></script>')
  for (const [name, text] of Object.entries(files)) await fs.writeFile(join(place, name), text)
  const handlers = new Map<string, (caller: Caller, ...args: any[]) => any>(), told: { url: string; failed: boolean }[] = [], opened: string[] = []
  const me: Caller = { id: '1', send: (channel, _, link) => { if (channel === 'plugins:browser') told.push(link as any) }, onClose() {} }, browser = { works: true }
  const service = new PluginService({ userData, pages: (token) => 'cfb://plugin-' + token + '/', root: () => null, broadcast() {}, openExternal: async (url) => { opened.push(url); if (!browser.works) throw Error('none') } })
  await service.start({ handle: (name, fn) => { handlers.set(name, fn) } })
  t.after(async () => { await service.dispose(); await fs.rm(dir, { recursive: true, force: true }) })
  const call = (name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(me, ...args)), as = (caller: Caller, name: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(name)!(caller, ...args))
  for (const p of await call('plugins:list') as PluginInfo[]) await call('plugins:enable', p.key, true, p.permissions, { opens: p.opens })
  const page: PluginPage = await call('plugins:openApp', 'user:notes')
  const begin = async (url = 'https://notes.test/login#/?back={redirect}') => {
    const count = told.length, done = call('plugins:signIn', page.token, { url, state })
    done.catch(() => {})
    for (let n = 0; n < 200 && told.length === count; n++) await wait(5)
    return { done, back: decodeURIComponent(/back=([^&]*)/.exec(told.at(-1)?.url ?? '')?.[1] ?? '') }
  }
  return { call, as, me, page, begin, told, opened, browser, dir }
}
const visit = (url: string) => fetch(url, { headers: { Connection: 'close' } })

test('a sign-in names its websites and is a permission of its own', () => {
  const lint = (m: object) => lintManifest(m, (path) => path !== 'missing.html').problems.join()
  assert.equal(lint(notes), '')
  assert.ok(pointsOf(lintManifest(notes, () => true).manifest).includes('account'))
  for (const site of ['http://notes.test', 'https://notes.test/path', 'https://*.test', 'javascript:x', 'http://127.0.0.1']) assert.match(lint({ ...notes, signIn: [site] }), /signIn/, site)
  assert.equal(lint({ ...notes, signIn: ['http://127.0.0.1:4000'] }), '')
  assert.match(lint({ ...notes, projects: [{ ...notes.projects[0], pick: 'missing.html' }] }), /找不到 missing\.html/)
  assert.match(lint({ ...notes, projects: [{ ...notes.projects[0], create: undefined }] }), /需要同时填写 create/)
  for (const channel of ['plugins:signIn', 'plugins:signInAgain', 'plugins:openPick']) assert.ok(!phoneChannels.has(channel) && !guestChannels.has(channel), channel)
})

test('the browser comes back with a code, once, to this computer only', async t => {
  const { call, page, begin, told, opened, browser } = await setup(t)
  const { done, back } = await begin()
  assert.match(back, /^http:\/\/127\.0\.0\.1:\d+\/auth-callback$/)
  assert.deepEqual([opened, told[0]!.failed], [[told[0]!.url], false])
  assert.equal((await visit(back + '?state=someone-elses-state&code=bad')).status, 400)
  // What is no address at all, as no browser would send it.
  const { hostname, port } = new URL(back)
  assert.equal(await new Promise((resolve, reject) => request({ hostname, port, path: '//' }, (res) => { res.resume(); resolve(res.statusCode) }).on('error', reject).end()), 400)
  assert.equal((await visit(back.replace('auth-callback', 'other') + '?state=' + state + '&code=bad')).status, 404)
  await call('plugins:signInAgain', page.token)
  assert.equal(opened.length, 2)
  assert.match(await (await visit(back + '?state=' + state + '&code=good')).text(), /已登录「云笔记」/)
  assert.deepEqual(await done, { code: 'good', state, redirect: back })
  await assert.rejects(visit(back + '?state=' + state + '&code=good'), 'it is closed afterwards')
  // Without a browser there is still the address.
  browser.works = false
  const second = await begin()
  for (let n = 0; n < 100 && !told.at(-1)!.failed; n++) await wait(5)
  assert.ok(told.at(-1)!.failed)
  await visit(second.back + '?state=' + state + '&error=access_denied')
  await assert.rejects(second.done, /在浏览器中取消/)
})

test('only the websites it named, only for its own page, and not longer than that is open', async t => {
  const { call, as, me, page, begin, opened } = await setup(t)
  for (const url of ['https://evil.test/?back={redirect}', 'https://notes.test@evil.test/', 'https://notes.test:444/', 'file:///etc/passwd']) await assert.rejects(call('plugins:signIn', page.token, { url, state }), /不在 signIn 里/, url)
  await assert.rejects(call('plugins:signIn', page.token, { url: 'https://notes.test/', state: 'short' }))
  assert.deepEqual(opened, [])
  await assert.rejects(as({ ...me, id: '2' }, 'plugins:signIn', page.token, { url: 'https://notes.test/', state }), /失效/)
  const first = await begin(), next = await begin()
  await assert.rejects(first.done, /已取消/, 'a second one takes the place of the first')
  await call('plugins:cancelSignIn', page.token)
  await assert.rejects(next.done, /已取消/)
  const last = await begin()
  await call('plugins:close', page.token)
  await assert.rejects(last.done, /已取消/)
})

test('switched off, or never asked for, it does not happen', async t => {
  const one = await setup(t)
  await one.call('plugins:permit', 'user:notes', 'account', false)
  const page: PluginPage = await one.call('plugins:openApp', 'user:notes')
  await assert.rejects(one.call('plugins:signIn', page.token, { url: 'https://notes.test/', state }), /已关闭/)
  const other = await setup(t, { ...notes, signIn: undefined })
  await assert.rejects(other.call('plugins:signIn', other.page.token, { url: 'https://notes.test/', state }), /没有在 signIn/)
})

test('the page that chooses has no project and only opens where there is one to choose', async t => {
  const { call, as } = await setup(t), page: PluginPage = await call('plugins:openPick', 'user:notes', 'book')
  assert.deepEqual([page.page, page.pick, page.app, page.title, page.project], ['pick.html', true, true, '云端笔记', undefined])
  assert.deepEqual((await call('plugins:projectKinds')).map((k: any) => [k.kind, k.pick]), [['book', true]])
  await assert.rejects(call('plugins:openPick', 'user:notes', 'nothing'), /未启用/)
  await assert.rejects(as({ id: '3', guest: { id: 'g', name: '小王' }, send() {}, onClose() {} }, 'plugins:openPick', 'user:notes', 'book'), /电脑/)
})

test('the page that chooses reaches the process of its plugin', async t => {
  const { call, dir } = await setup(t, { ...notes, main: 'main.mjs' }, { 'main.mjs': 'export default { methods: { hello: () => "here" } }' })
  assert.ok(dir)
  const page: PluginPage = await call('plugins:openPick', 'user:notes', 'book')
  assert.equal(await call('plugins:call', page.token, 'backend.call', ['hello']), 'here')
})
