// npm run build && node_modules/.bin/electron scripts/test-plugin-sign-in.cjs
// A plugin whose content is on a website: signing in there with the browser of the system, choosing what the new project
// is about, and then the project itself. The website is a stand-in. BOHU_TEST_SHOT=<folder> keeps pictures, BOHU_TEST_THEME=dark.
const { app, dialog, nativeTheme, shell } = require('electron')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { createServer } = require('node:http')
const { chmodSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-sign-in-'))), profile = join(tmp, 'profile'), root = join(tmp, '项目'), plugin = join(profile, 'plugins/notes')
for (const dir of [root, join(plugin, 'bin')]) mkdirSync(dir, { recursive: true })
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = process.env.BOHU_TEST_THEME || 'light'

// The website: a page that asks, and a code that is traded once for whoever holds the verifier.
let challenge = '', site = ''
const website = createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  const url = new URL(req.url, 'http://x'), send = (status, value) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value))
  if (url.pathname === '/token') { const { code, verifier } = JSON.parse(body); return code === 'once' && createHash('sha256').update(verifier).digest('base64url') === challenge ? (challenge = '', send(200, { token: 'secret-of-the-user' })) : send(400, {}) }
  if (url.pathname === '/notes') return req.headers.authorization === 'Bearer secret-of-the-user' ? send(200, [{ id: 'n1', name: '云端排期' }, { id: 'n2', name: '采访提纲' }]) : send(401, {})
  send(404, {})
})

const program = `#!/usr/bin/env node
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
const { BOHU_TOKEN, BOHU_DATA, BOHU_KEY } = process.env, site = 'SITE', kept = join(BOHU_DATA, 'account'), key = Buffer.from(BOHU_KEY, 'hex')
const save = text => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); const body = Buffer.concat([c.update(text), c.final()]); writeFileSync(kept, Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 }) }
const load = () => { if (!existsSync(kept)) return ''; const b = readFileSync(kept), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return d.update(b.subarray(28), undefined, 'utf8') + d.final('utf8') }
let verifier = ''
const list = () => fetch(site + '/notes', { headers: { Authorization: 'Bearer ' + load() } })
const server = createServer(async (req, res) => {
  if (req.headers['x-bohu-token'] !== BOHU_TOKEN) return res.writeHead(403).end()
  let body = ''; for await (const part of req) body += part
  const send = (status, value) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value)), path = new URL(req.url, 'http://x').pathname
  if (path === '/login') { verifier = randomBytes(48).toString('base64url'); const state = randomBytes(18).toString('base64url'); return send(200, { state, url: site + '/login?back={redirect}&state=' + state + '&challenge=' + createHash('sha256').update(verifier).digest('base64url') }) }
  if (path === '/finish') { const { code } = JSON.parse(body), r = await fetch(site + '/token', { method: 'POST', body: JSON.stringify({ code, verifier }) }); if (!r.ok) return send(400, {}); save((await r.json()).token); return send(200, {}) }
  if (path === '/notes') { const r = await list(); return send(r.status, r.ok ? await r.json() : null) }
  if (path === '/open') { const { id } = JSON.parse(readFileSync(decodeURIComponent(req.headers['x-bohu-file']), 'utf8')), all = await (await list()).json(); return send(200, all.find(n => n.id === id)) }
  send(404, null)
})
server.listen(0, '127.0.0.1', () => console.log('BOHU_READY ' + JSON.stringify({ port: server.address().port })))
process.stdin.resume().on('end', () => process.exit(0))
`
const pick = `<!doctype html><meta charset="utf-8"><script src="bohu.js"></script><link rel="stylesheet" href="bohu.css"><body style="padding:8px 22px"><p id="say"></p><button id="login" class="primary" hidden>登录</button><ul id="list"></ul><script>
const $ = id => document.getElementById(id), post = (path, body) => fetch(bohu.server.url(path), { method: 'POST', body: JSON.stringify(body ?? {}) })
const draw = async () => {
  const r = await fetch(bohu.server.url('notes')); $('login').hidden = r.ok; $('say').textContent = r.ok ? '选择一份笔记' : '登录后可以选择云端的笔记'
  $('list').replaceChildren(...(r.ok ? await r.json() : []).map(n => { const b = document.createElement('button'); b.textContent = n.name; b.onclick = async () => { const made = await bohu.projects.create({ name: n.name, content: JSON.stringify({ id: n.id }) }); $('say').textContent = made ? '已新建' : '没有新建' }; const li = document.createElement('li'); li.append(b); return li }))
}
$('login').onclick = async () => { const back = await bohu.ui.signIn(await (await post('login')).json()); if (!back) return void ($('say').textContent = '没有登录'); await post('finish', back); await draw() }
bohu.ready.then(draw)</script>`

let step = 'start', visited = []
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note, tries = 300) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([Promise.resolve().then(work).catch(() => false), wait(3000)])) return; await wait(40) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,700)')) }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim().startsWith(${JSON.stringify(text)})||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const click = async (scope, text) => { await until(() => run(`!!${named(scope, text)}`), step + ', then ' + text); await run(named(scope, text) + '.click()') }
  const page = (code) => web.mainFrame.framesInSubtree.filter((f) => f !== web.mainFrame && /\/ui\//.test(f.url)).at(-1)?.executeJavaScript(code)
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(700); writeFileSync(join(process.env.BOHU_TEST_SHOT, `sign-in-${process.env.BOHU_TEST_THEME || 'light'}-${name}.png`), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  await until(() => run("!!document.querySelector('.plugin-line')"), 'client')
  await run("document.querySelector('.guide-close,.guide button[aria-label=关闭]')?.click()")
  await run("window.desktop.plugins.list().then(l=>{const p=l.find(p=>p.key==='user:notes');return window.desktop.plugins.enable(p.key,true,p.permissions,{opens:p.opens})}).then(()=>1)")
  await until(() => run("window.desktop.plugins.projectKinds().then(k=>k.length===1&&k[0].pick)"), 'kind')
  await click('button', '新建项目')
  await click('[role=menuitem]', '云笔记')
  await until(() => run("/云端笔记/.test([...document.querySelectorAll('[role=menu]')].at(-1)?.innerText)"), 'menu')
  assert.ok(!await run("/打开已有/.test([...document.querySelectorAll('[role=menu]')].at(-1).innerText)"), 'such a file is nothing to look for')
  await shot('menu')
  await click('[role=menu] button, [role=menuitem]', '云端笔记')
  await until(() => page("document.getElementById('say').textContent.includes('登录后')"), 'asks to sign in')
  await shot('pick')

  // Thought better of it.
  await page("document.getElementById('login').click()")
  await until(() => run("document.querySelector('.login-dialog input')?.value.startsWith('" + site + "')"), 'waits for the browser')
  assert.match(await run("document.querySelector('.login-dialog').innerText"), /在浏览器中登录「云笔记」/)
  await shot('wait')
  await click('.login-dialog button', '取消登录')
  await until(() => page("document.getElementById('say').textContent==='没有登录'"), 'the page knows')
  assert.ok(!await run("!!document.querySelector('.login-dialog')"))
  // Said no on the website, which is where it can be tried again.
  const back = (query) => { const at = new URL(visited.at(-1)); challenge = at.searchParams.get('challenge'); return fetch(at.searchParams.get('back') + '?state=' + at.searchParams.get('state') + '&' + query, { headers: { Connection: 'close' } }) }
  await page("document.getElementById('login').click()")
  await until(() => visited.length === 2, 'second')
  await back('error=access_denied')
  await until(() => run("/取消/.test(document.querySelector('.login-dialog [role=alert]')?.innerText)"), 'said no')
  await shot('refused')
  await click('.login-dialog button', '重新登录')
  await until(() => visited.length === 3, 'third')
  assert.match(await (await back('code=once')).text(), /已登录「云笔记」/)
  await until(() => page("document.querySelectorAll('#list button').length===2"), 'signed in')
  await shot('list')
  const kept = readdirSync(join(profile, 'plugin-data'), { recursive: true }).filter((f) => /account$/.test(String(f)))
  assert.equal(kept.length, 1)
  assert.ok(!readFileSync(join(profile, 'plugin-data', String(kept[0]))).includes('secret-of-the-user'), 'nothing is readable on the disk')

  let offered = ''
  dialog.showSaveDialog = async (_, options) => { offered = options.defaultPath; return { canceled: true } }
  await page("document.querySelector('#list button').click()")
  await until(() => page("document.getElementById('say').textContent==='没有新建'"), 'no place chosen')
  assert.match(offered, /云端排期$/)
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: join(tmp, '我的排期') })
  await page("document.querySelector('#list button').click()")
  await until(() => run("!document.querySelector('.pick-dialog')&&!!document.querySelector('.project-page')"), 'the project opens')
  await until(() => page("document.getElementById('note').textContent==='云端排期'"), 'with what was chosen')
  assert.deepEqual(JSON.parse(readFileSync(join(tmp, '我的排期/我的排期.note'), 'utf8')), { id: 'n1' })
  await shot('project')
  // What it may do is in the list, and can be switched off there.
  await run("document.querySelector('.plugin-line .plugin-all').click()")
  await click('.plugin-card button', '云笔记')
  await until(() => run("document.querySelector('.plugin-permissions')?.innerText.includes('在浏览器里登录它的网站')"), 'permission')
  await shot('permission')
  console.log('PASS menu, sign in, cancel, refused, again, sealed, choose, place, project, permission')
}
const fail = async (error) => { console.error('FAIL at: ' + step, error); app.exit(1) }
setTimeout(() => void fail(Error('Test timed out')), 120_000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
website.listen(0, '127.0.0.1', () => {
  site = 'http://127.0.0.1:' + website.address().port
  const run = Object.fromEntries(['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64'].map((t) => [t, 'bin/server.mjs']))
  writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'notes', name: '云笔记', version: '0.1.0', api: 1, look: { color: '#4a6fd0' }, server: { run }, signIn: [site], projects: [{ id: 'book', title: '云端笔记', entry: 'index.html', files: ['*.note'], create: '云端笔记', pick: 'pick.html' }] }))
  writeFileSync(join(plugin, 'bin/server.mjs'), program.replace('SITE', site)); chmodSync(join(plugin, 'bin/server.mjs'), 0o755)
  writeFileSync(join(plugin, 'pick.html'), pick)
  writeFileSync(join(plugin, 'index.html'), `<!doctype html><meta charset="utf-8"><script src="bohu.js"></script><link rel="stylesheet" href="bohu.css"><h1 id="note" style="padding:24px"></h1><script>fetch(bohu.server.url('open')).then(r => r.json()).then(n => { document.getElementById('note').textContent = n.name })</script>`)
  shell.openExternal = async (url) => { visited.push(url) }
  app.once('browser-window-created', (_event, win) => {
    win.hide(); win.setSize(1360, 880)
    win.webContents.setBackgroundThrottling(false)
    win.webContents.once('did-finish-load', () => test(win).then(() => app.quit(), fail))
  })
  require('../out/main/index.js')
})
