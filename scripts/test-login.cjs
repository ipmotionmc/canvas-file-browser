// npm run build && node_modules/.bin/electron scripts/test-login.cjs
// Signing in when the browser does not react. The website is a stand-in and no real browser opens.
const { app, clipboard, nativeTheme, shell } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-login-')))
const profile = join(tmp, 'profile'), root = join(tmp, '灯塔')
for (const dir of [profile, root]) mkdirSync(dir)
app.setPath('userData', profile); app.setPath('sessionData', profile)
app.commandLine.appendSwitch('lang', 'zh-CN')
app.commandLine.appendSwitch('use-mock-keychain')
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
process.env.PATH = tmp + delimiter + process.env.PATH
// Newer than any other here and signed out, so the real ones are not asked.
for (const [name, version] of [['codex', 'codex-cli 99.0.0'], ['claude', '99.0.0 (test)']]) writeFileSync(join(tmp, name), `#!/bin/sh\n[ "$1" = --version ] && echo "${version}" && exit 0\nexit 1\n`, { mode: 0o700 })
const opened = []
let open = () => new Promise(() => {}), copied = ''
shell.openExternal = (url) => { opened.push(url); return open() }
// The clipboard of whoever runs this stays as it is.
clipboard.writeText = (text) => { copied = text }
const site = createServer((req, res) => {
  req.resume()
  const send = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
  if (req.url === '/device/token') { let body = ''; req.on('data', (part) => { body += part }); req.on('end', () => JSON.parse(body).code === 'once' ? send(200, { token: 'token' }) : send(400, { error: { message: '授权码无效' } })); return }
  if (req.url === '/device/me') return send(200, { user: { name: '小唐', email: 'tang@example.test' }, wallet: { remaining: 1e6, granted: 1e6 }, gift: { state: 'none' } })
  send(404, {})
})
let step = ''
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const text = (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g,' ').trim() ?? ''`)
  const until = async (work, note) => { step = note; for (let n = 0; n < 200; n++) { if (await work()) return; await wait(50) } throw Error('Timeout: ' + note) }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(400); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'login-' + name + '.png'), (await web.capturePage()).toPNG()) } }
  const press = (scope, words) => run(`[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(b=>(b.innerText.trim()||b.ariaLabel)===${JSON.stringify(words)}).click()`)
  const dialog = () => text('.login-dialog'), entry = () => text('.account-entry')
  const link = () => run("document.querySelector('.login-link input')?.value ?? ''")
  const back = (url, code) => { const q = new URL(url).searchParams; return fetch(`${q.get('redirect_uri')}?state=${q.get('state')}&code=${code}`) }
  // Someone working in another window must not close what is under test.
  await run("window.addEventListener('blur',e=>e.stopImmediatePropagation(),true)")
  nativeTheme.themeSource = 'light'
  await until(async () => await entry() === '登录', 'signed out')

  // Nothing comes up: the address is there to copy.
  await run("document.querySelector('.account-entry').click()")
  await until(async () => (await link()).startsWith('https://site.test/account/?'), 'address')
  assert.equal(opened.length, 1)
  assert.equal(await link(), opened[0])
  assert.match(await dialog(), /正在打开浏览器.*复制地址.*10 分钟内有效/)
  await shot('waiting')
  await press('.login-dialog', '复制地址')
  await until(async () => /已复制/.test(await dialog()), 'copied')
  assert.equal(copied, opened[0])

  // Closed by the key, it still waits, and comes back with the same address.
  web.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); web.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await until(async () => !await dialog(), 'closed')
  assert.equal(await entry(), '等待授权…')
  await run("document.querySelector('.account-entry').click()")
  await until(async () => await link() === opened[0], 'the same address')

  // The system says there is no browser.
  open = () => Promise.reject(Error('no browser'))
  await press('.login-dialog', '再打开一次')
  await until(async () => /没能自动打开浏览器/.test(await dialog()), 'could not open')
  assert.equal(opened[1], opened[0])
  await shot('failed')
  await press('.login-dialog', '取消登录')
  await until(async () => await entry() === '登录' && !await dialog(), 'cancelled')

  // From Settings, it is above them, and an error there can be tried again.
  await run("document.querySelector('.open-settings').click()")
  await until(() => run("!!document.querySelector('.preferences')"), 'settings')
  await run("[...document.querySelectorAll('.preferences nav button, .preferences [role=tab]')].find(b=>/Agent|智能体/.test(b.innerText)).click()")
  await until(() => run("!!document.querySelector('.bohu-primary')"), 'settings')
  await run("document.querySelector('.bohu-primary').click()")
  await until(async () => await link() === opened[2], 'address over the settings')
  assert.notEqual(opened[2], opened[0])
  assert.ok(await run("(b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})(document.querySelector('.login-link button'))"), 'the dialog is on top')
  await shot('settings')
  await back(opened[2], 'wrong')
  await until(async () => /授权码无效/.test(await dialog()), 'refused')
  await shot('error')
  await press('.login-dialog', '重新登录')
  await until(async () => opened.length === 4 && await link() === opened[3], 'again')
  nativeTheme.themeSource = 'dark'
  await until(() => run("document.documentElement.dataset.theme==='dark'"), 'dark')
  await shot('dark')

  // Opened by hand, it ends by itself.
  await back(opened[3], 'once')
  await until(async () => !await dialog() && (await entry()).endsWith('小唐'), 'signed in')
  assert.match(await text('.bohu-account'), /小唐/)
  await shot('done')
}
const limit = setTimeout(() => { console.error('Timed out at', step); app.exit(1) }, 60_000)
site.listen(0, '127.0.0.1', () => {
  process.env.CANVAS_ACCOUNT_URL = `http://127.0.0.1:${site.address().port}`
  process.env.CANVAS_ACCOUNT_PAGE = 'https://site.test/account/'
  app.once('browser-window-created', (_, win) => { win.hide(); win.webContents.setBackgroundThrottling(false); win.webContents.once('did-finish-load', () => test(win).then(() => { console.log('Login test passed'); return 0 }, async (error) => {
    console.error('at', step, error); console.error(await win.webContents.executeJavaScript('document.body.innerText').catch(() => '')); return 1
  }).then((code) => { clearTimeout(limit); site.close(); app.once('quit', () => rmSync(tmp, { recursive: true, force: true })); app.exit(code) })) })
  require('../out/main/index.js')
})
