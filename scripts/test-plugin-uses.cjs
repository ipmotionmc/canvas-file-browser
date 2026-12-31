// npm run build && node_modules/.bin/electron scripts/test-plugin-uses.cjs
// A plugin that keeps its data with another one, in the client: what is missing, where the data goes, and then a colleague
// in a browser of their own who gets this plugin and nothing else, also after the client was started again. BOHU_TEST_SHOT=<folder> keeps pictures, BOHU_TEST_THEME=dark.
const { app, dialog, nativeTheme, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
// The client runs twice with the same profile, each time in a process of its own.
if (!process.env.BOHU_TEST_RUN) {
  app.dock?.hide()
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-uses-'))), run = (n) => spawnSync(process.execPath, [__filename], { stdio: 'inherit', env: { ...process.env, BOHU_TEST_RUN: n, BOHU_TEST_DIR: dir } }).status
  const code = run('1') || run('2')
  rmSync(dir, { recursive: true, force: true })
  process.exit(code ?? 1)
}
const again = process.env.BOHU_TEST_RUN === '2', tmp = process.env.BOHU_TEST_DIR, profile = join(tmp, 'profile'), root = join(tmp, '项目'), plugins = join(profile, 'plugins'), fixture = join(__dirname, '../tests/fixtures/ledger')
if (!again) {
for (const dir of [root, join(plugins, 'crm')]) mkdirSync(dir, { recursive: true })
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
writeFileSync(join(plugins, 'crm/plugin.json'), JSON.stringify({ id: 'crm', name: '门店记账', version: '0.1.0', api: 1, description: '几个人一起记账', app: { entry: 'index.html' }, uses: ['ledger'], look: { color: '#b0692b' } }))
writeFileSync(join(plugins, 'crm/index.html'), `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><script src="bohu.js"></script><link rel="stylesheet" href="bohu.css">
<body style="padding:24px"><h1>门店记账</h1><p id="me"></p><p id="where"></p><p id="wrong" role="alert"></p><button id="again" hidden>重试</button><ul id="list"></ul><form><input name="line" placeholder="一笔账"><button>记下</button></form><script>
const $ = id => document.getElementById(id)
let db
const ask = (name, input) => fetch(db.url('bohu/agent/' + name), { method: 'POST', body: JSON.stringify({ input }) }).then(async r => r.ok ? r.json() : Promise.reject(Error((await r.json()).error)))
const draw = async () => { $('list').replaceChildren(...(await ask('list')).value.map(t => Object.assign(document.createElement('li'), { textContent: t }))) }
const start = async options => {
  $('wrong').textContent = ''; $('again').hidden = true
  try { await bohu.ready; $('me').textContent = bohu.me.owner ? '主人' : '同事 ' + bohu.me.name; db = await bohu.use('ledger', options); $('where').textContent = '数据在 ' + db.project.name; await draw(); clearInterval(window.timer); window.timer = setInterval(draw, 400) }
  catch (error) { $('wrong').textContent = error.message; $('again').hidden = false }
}
$('again').onclick = () => start(); document.forms[0].onsubmit = async e => { e.preventDefault(); const f = e.target.line; await ask('add', { lines: [(bohu.me.name || '主人') + '：' + f.value] }); f.value = ''; await draw() }
start()</script>`)
}
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = process.env.BOHU_TEST_THEME || 'light'

let step = 'start', guest
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note, tries = 300) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([Promise.resolve().then(work).catch(() => false), wait(3000)])) return; await wait(40) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,700)') + '\nguest: ' + await guest?.webContents.executeJavaScript('document.body.innerText.slice(0,500)').catch(() => '')) }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim().startsWith(${JSON.stringify(text)})||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const click = async (scope, text) => { await until(() => run(`!!${named(scope, text)}`), step + ', then ' + text); await run(named(scope, text) + '.click()') }
  const inner = (contents) => contents.mainFrame.framesInSubtree.find((f) => f !== contents.mainFrame && /\/ui\//.test(f.url)), page = (code, contents = web) => inner(contents)?.executeJavaScript(code)
  const shot = async (name, contents = web) => { if (process.env.BOHU_TEST_SHOT) { await wait(700); writeFileSync(join(process.env.BOHU_TEST_SHOT, `uses-${process.env.BOHU_TEST_THEME || 'light'}-${name}.png`), (await contents.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const enable = async (key) => run(`window.desktop.plugins.list().then(l=>{const p=l.find(p=>p.key===${JSON.stringify(key)});return window.desktop.plugins.enable(p.key,true,p.permissions,{opens:p.opens})}).then(()=>1)`)
  await until(() => run("!!document.querySelector('.plugin-line')"), 'client')
  await run("document.querySelector('.guide-close,.guide button[aria-label=关闭]')?.click()")
  if (again) return second()

  await first()
  async function first() {
  // Not there: it says so, and leads to where it can be installed.
  await enable('user:crm')
  await run("document.querySelector('.plugin-fold[aria-expanded=false]')?.click()")
  await click('.plugin-items button', '门店记账')
  await until(() => run("document.querySelector('.use-dialog')?.innerText.includes('需要先安装「ledger」')"), 'what is missing')
  await shot('missing')
  await click('.use-dialog button', '以后再说')
  await until(() => page("document.getElementById('wrong').textContent==='需要先安装「ledger」'"), 'the page knows why')

  // Installed, but it does not offer itself: a plugin decides that, not the one that wants it.
  cpSync(fixture, join(plugins, 'ledger'), { recursive: true })
  const manifest = JSON.parse(readFileSync(join(fixture, 'plugin.json'), 'utf8'))
  writeFileSync(join(plugins, 'ledger/api.md'), '# 接口')
  writeFileSync(join(plugins, 'ledger/plugin.json'), JSON.stringify({ ...manifest, provides: { about: '读写账本', docs: 'api.md' } }))
  await until(() => run("window.desktop.plugins.list().then(l=>l.some(p=>p.key==='user:ledger'))"), 'found')
  await page("document.getElementById('again').click()")
  await until(() => run("document.querySelector('.use-dialog')?.innerText.includes('需要先启用「账本」')"), 'switched off')
  await click('.use-dialog button', '以后再说')
  await enable('user:ledger')
  await page("document.getElementById('again').click()")
  await until(() => run("document.querySelector('.use-dialog')?.innerText.includes('的数据放在哪里')"), 'where')
  await shot('where')
  // Closing it is an answer as well.
  await click('.use-dialog button', '取消')
  await until(() => page("document.getElementById('wrong').textContent.includes('还没有选择')"), 'nothing chosen')
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: join(tmp, '一店账本') })
  await page("document.getElementById('again').click()")
  await click('.use-dialog button', '新建一个')
  await until(() => page("document.getElementById('where').textContent==='数据在 一店账本'"), 'data')
  assert.ok(existsSync(join(tmp, '一店账本/.bohu/project.json')))
  const add = (text, contents) => page(`(f=>{f.line.value=${JSON.stringify(text)};f.requestSubmit()})(document.forms[0])`, contents), lines = (contents) => page("document.getElementById('list').innerText", contents)
  await add('盒饭 32')
  await until(async () => (await lines()).includes('盒饭 32'), 'written')
  assert.match(readFileSync(join(tmp, '一店账本/一店账本.ledger'), 'utf8'), /盒饭 32/)
  // What it may do is said in words, with the name of the other one.
  await run("document.querySelector('.plugin-line .plugin-all').click()")
  await click('.plugin-card button', '门店记账')
  await until(() => run("document.querySelector('.plugin-permissions')?.innerText.includes('账本：读写账本')"), 'permission')
  await shot('permission')
  await click('.plugin-items button', '门店记账')

  // Shared: nothing listens before, and only this plugin afterwards.
  assert.deepEqual((await run('window.desktop.phone.status()')).shares, [])
  await click('.plugin-app header button', '分享给同事')
  await until(() => run("!!document.querySelector('.share-dialog .primary')"), 'sharing')
  await shot('share-start')
  await click('.share-dialog button', '开始分享')
  await until(() => run("!!document.querySelector('.share-dialog .phone-code')"), 'link')
  await shot('share-link')
  const status = await run('window.desktop.phone.status()'), link = status.shares[0].link
  assert.ok(!status.on && !status.link, 'the phone access of the user stays off')
  await click('.share-dialog button', '完成')

  guest = new BrowserWindow({ show: false, width: 1100, height: 760, webPreferences: { partition: 'persist:colleague', backgroundThrottling: false } })
  const there = guest.webContents, ask = (code) => there.executeJavaScript(code), said = []
  there.on('console-message', (e) => { if (e.level === 'error') said.push(e.message.slice(0, 200)) })
  await guest.loadURL(link)
  await until(() => ask("!document.getElementById('f').hidden"), 'name'); await shot('guest-name', there)
  await ask("(m=>{m.value='小王';document.getElementById('f').requestSubmit()})(document.getElementById('m'))")
  await until(() => run("!!document.querySelector('.phone-request')"), 'the user is asked')
  await until(() => ask("/^[0-9]{4}$/.test(document.getElementById('n').textContent)"), 'number')
  assert.equal(await ask("document.getElementById('n').textContent"), await run("document.querySelector('.phone-request output').textContent"))
  assert.match(await run("document.querySelector('.phone-request').innerText"), /允许「小王」使用「门店记账」/)
  await shot('request'); await shot('guest-wait', there)
  await click('.phone-request button', '允许')
  await until(() => page("document.getElementById('where')?.textContent==='数据在 一店账本'", there), 'in'); await shot('guest', there)
  assert.equal(await page("document.getElementById('me').textContent", there), '同事 小王')
  // The same data, at once, in both directions.
  await add('奶茶 18', there)
  await until(async () => (await lines()).includes('小王：奶茶 18'), 'the user sees it')
  await add('房租 3000')
  await until(async () => (await lines(there)).includes('房租 3000'), 'the colleague sees it')
  await shot('both')
  // Whatever else they try.
  for (const [channel, arg] of [['agent:snapshot'], ['fs:list', root], ['projects:list'], ['plugins:list'], ['phone:status'], ['plugins:openApp', 'user:ledger']]) assert.match(await ask(`fetch('/api/call/'+encodeURIComponent(${JSON.stringify(channel)}),{method:'POST',headers:{'content-type':'application/json','x-client':'${'0'.repeat(36)}'},body:JSON.stringify(${JSON.stringify([arg].filter(Boolean))})}).then(async r=>r.status+' '+await r.text())`), /^(404|500) /, channel)
  assert.deepEqual(said.filter((t) => !/\b(404|500)\b/.test(t)), [])
  // On a phone as well.
  guest.setContentSize(390, 760); await shot('guest-phone', there)

  // Come back without being asked again, then stopped for everybody.
  await guest.loadURL(new URL('/', link).href)
  await until(() => page("document.getElementById('where')?.textContent==='数据在 一店账本'", there), 'back')
  await click('.plugin-app header button', '分享给同事')
  await until(() => run("document.querySelector('.share-people')?.innerText.includes('正在使用')"), 'who'); await shot('people')
  await click('.share-dialog button', '停止分享')
  await click('.confirm-dialog button', '停止分享')
  await until(() => run('window.desktop.phone.status().then(s=>!s.shares.length)'), 'stopped')
  await until(() => ask("document.body.innerText.includes('分享已停止')"), 'told that it is over'); assert.ok(!inner(there), 'nothing of it is left'); await shot('over', there)
  await until(() => fetch(new URL('/', link)).then(() => false, () => true), 'nothing listens any more')
  assert.deepEqual(await lines(), await lines(), 'the user goes on')
  // Shared again, the page that was left open comes back by itself, without being asked who it is.
  await click('.share-dialog button', '开始分享')
  await until(() => page("document.getElementById('where')?.textContent==='数据在 一店账本'", there), 'back by itself')
  // What colleagues call the user. Left empty it is the account of the computer.
  const own = (text) => run(`(i=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(text)});i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})(document.querySelector('.share-name input'))`)
  await own('  陈姐 '); await until(() => run("window.desktop.phone.status().then(s=>s.owner==='陈姐'&&document.querySelector('.share-name input').value==='陈姐')"), 'the name of the user'); await shot('own-name')
  await click('.share-dialog button', '完成')
  await until(() => run("!!document.querySelector('.plugin-items [aria-label=正在分享给同事]')"), 'the mark in the sidebar'); await shot('mark')
  writeFileSync(join(tmp, 'link'), (await run('window.desktop.phone.status()')).shares[0].link)
  await there.session.cookies.flushStore()
  console.log('PASS missing, off, where, new project, permission, share, name, number, same data, nothing else, back, stopped, again')
  }

  /** The client was closed and started again. Nobody opened anything in it yet. */
  async function second() {
  const link = readFileSync(join(tmp, 'link'), 'utf8')
  await until(() => run("!!document.querySelector('.plugin-items [aria-label=正在分享给同事]')"), 'shared again by itself')
  const status = await run('window.desktop.phone.status()')
  assert.deepEqual([status.on, status.link, status.owner, status.shares.map((s) => s.link)], [false, undefined, '陈姐', [link]], 'the same link, and phones stay out')
  guest = new BrowserWindow({ show: false, width: 1100, height: 760, webPreferences: { partition: 'persist:colleague', backgroundThrottling: false } })
  const there = guest.webContents, ask = (code) => there.executeJavaScript(code)
  await guest.loadURL(new URL('/', link).href)
  await until(() => page("document.getElementById('where')?.textContent==='数据在 一店账本'", there), 'in without being asked')
  await click('.plugin-items button', '门店记账')
  await until(() => page("document.getElementById('where')?.textContent==='数据在 一店账本'"), 'the user as well')
  await page("(f=>{f.line.value='水电 210';f.requestSubmit()})(document.forms[0])")
  await until(async () => (await page("document.getElementById('list').innerText", there)).includes('陈姐：水电 210'), 'the colleague sees the name')
  await click('.plugin-app header button', '分享给同事')
  // Only this one is sent away.
  await click('.share-people button', '移除')
  await click('.confirm-dialog button', '移除')
  await until(() => ask("/分享已停止/.test(document.body.innerText)"), 'removed')
  await until(() => ask("fetch('/api/session').then(r=>r.status===401)"), 'the pass is void')
  // Switched off, nothing listens. Switched on, it is shared as before.
  await click('.share-dialog button', '完成')
  await run("window.desktop.plugins.enable('user:crm',false,[],{}).then(()=>1)")
  await until(() => fetch(new URL('/', link)).then(() => false, () => true), 'nothing listens while it is off')
  await enable('user:crm')
  await until(() => fetch(new URL('/', link)).then(() => true, () => false), 'and it is back')
  console.log('PASS after a restart: shared, same link, name, colleague, removed, off, on')
  }
}
const fail = async (error) => { console.error('FAIL at: ' + step, error); if (process.env.BOHU_TEST_SHOT) for (const [n, w] of [['client', BrowserWindow.getAllWindows()[0]], ['guest', guest]]) if (w && !w.isDestroyed()) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'uses-failed-' + n + '.png'), (await w.webContents.capturePage(undefined, { stayHidden: true })).toPNG()); app.exit(1) }
setTimeout(() => void fail(Error('Test timed out')), 180_000)
app.on('window-all-closed', () => {})
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setSize(1360, 880)
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => { guest.destroy(); app.quit() }, fail))
})
require('../out/main/index.js')
