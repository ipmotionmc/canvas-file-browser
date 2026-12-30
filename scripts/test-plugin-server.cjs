// npm run build && node_modules/.bin/electron scripts/test-plugin-server.cjs
// A plugin with a native program: its sandboxed page uploads, listens to events, opens a WebSocket and hands over a file,
// on the computer, on an emulated phone and at the address it has while it is written. Windows, pages, the program and
// the phone's server are real. The program is a script, so this needs macOS or Linux.
const { app, session, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { cpSync, existsSync, mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-server-')))
const profile = join(tmp, 'profile'), root = join(tmp, '海岛 账目'), other = join(tmp, '灯塔短片'), fixture = join(__dirname, '../tests/fixtures/ledger')
for (const dir of [join(profile, 'plugins'), join(root, '.bohu'), other]) mkdirSync(dir, { recursive: true })
const copy = (to, change) => { cpSync(fixture, to, { recursive: true }); const file = join(to, 'plugin.json'); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), app: { entry: 'ui/index.html' }, ...change })) }
copy(join(profile, 'plugins/ledger'), {})
copy(join(tmp, 'source'), { id: 'written', name: '正在写', projects: undefined })
writeFileSync(join(root, '.bohu/project.json'), JSON.stringify({ version: 1, plugin: 'ledger', kind: 'book', file: '账目.ledger' }))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
process.env.HOME = process.env.USERPROFILE = tmp
const phoneAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1'
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

/** Runs inside the page, with nothing but what a page has. */
const visit = `(async () => {
  const at = bohu.server, json = async (path, init) => { const r = await fetch(at.url(path), init); return { status: r.status, body: await r.json() } }
  const denied = []; addEventListener('securitypolicyviolation', e => denied.push(e.violatedDirective + ' ' + e.blockedURI))
  const who = (await json('who', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Bohu-Project': 'elsewhere' }, body: '{}' })).body
  const upload = (await json('upload', { method: 'POST', body: new Blob([new Uint8Array(48 * 1024 * 1024).fill(9)]) })).body.size
  const range = await fetch(at.url('range'), { headers: { Range: 'bytes=2-5' } }).then(async r => [r.status, r.headers.get('content-range'), await r.text()])
  const reader = (await fetch(at.url('big?size=20000000'))).body.getReader(); let big = 0
  for (let part; !(part = await reader.read()).done;) big += part.value.length
  const events = await new Promise((done, fail) => { const heard = [], source = new EventSource(at.url('events')); source.onmessage = ({ data }) => { if (heard.push(data) === 3) { source.close(); done(heard) } }; source.onerror = () => fail(Error('events')) })
  const ws = new WebSocket(at.socket('live')), said = []
  await new Promise((done, fail) => { ws.onmessage = ({ data }) => { if (said.push(data) === 1) ws.send('你好'); else done() }; ws.onerror = () => fail(Error('socket')) })
  window.live = ws; window.ended = false; ws.onclose = () => { window.ended = true }
  const picture = document.querySelector('img')
  await picture.decode().catch(() => {})
  let origin = 'none'; try { localStorage.x = 1; origin = 'storage' } catch {}
  const beside = await fetch(at.url('who').replace('/server/', '/file/x')).then(r => r.status, () => 'refused')
  return { who, upload, range, big, events, said, picture: picture.naturalWidth, first: window.address === at.url('who'), origin, beside, denied }
})()`
const checked = (seen, project, device) => {
  assert.deepEqual([seen.who.method, seen.who.project, seen.who.file, seen.who.device], ['PUT', project, project && join(project, '账目.ledger'), device])
  assert.deepEqual([seen.who.headers.origin, seen.who.headers.cookie, seen.who.headers['x-bohu-token'].length], [undefined, undefined, 64])
  assert.deepEqual([seen.upload, seen.range, seen.big, seen.events], [48 * 1024 * 1024, [206, 'bytes 2-5/10', '2345'], 20000000, ['1', '2', '3']])
  assert.deepEqual([seen.said, seen.picture, seen.first, seen.origin], [['project ' + (project ?? ''), 'echo 你好'], 20, true, 'none'])
}

let step = 'start', phone
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note) => { step = note; for (let n = 0; n < 300; n++) { if (await Promise.race([Promise.resolve().then(work).catch(() => false), wait(3000)])) return; await wait(50) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,1500)')) }
  const shot = async (name, from = web) => { if (process.env.BOHU_TEST_SHOT) { await wait(400); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await from.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const frame = (contents, token) => contents.mainFrame.framesInSubtree.find((f) => f !== contents.mainFrame && f.url.includes(token) && /\/ui\//.test(f.url))
  const inside = async (contents, token, code) => { let f; await until(async () => (f = frame(contents, token)) && await f.executeJavaScript('!!window.bohu'), 'page ' + token.slice(0, 6)); return f.executeJavaScript(code) }
  /** What the window hands over goes where a person would have put it. */
  const saved = (from) => new Promise((done) => from.once('will-download', (_event, item) => { const to = join(tmp, 'saved-' + item.getFilename()); item.setSavePath(to); item.once('done', (_e, state) => done([state, item.getFilename(), existsSync(to) && readFileSync(to, 'utf8')])) }))
  const download = "bohu.ui.download(new Blob(['日期,金额\\n一月,12']), '账目/一月.csv').then(()=>'asked')"
  await until(() => run("!!document.querySelector('.plugin-items button')"), 'found')
  await run("window.desktop.plugins.enable('user:ledger',true,['process'],{opens:['*.ledger']})")

  // The page of its own, opened the way a person does it.
  await until(() => run("(b=>b&&(b.click(),true))(document.querySelector('.plugin-items button'))"), 'item')
  let own
  // The workspace shows the project's own page meanwhile, so this one is looked for where it is.
  await until(async () => (own = /plugin-([a-f0-9]+)/.exec(await run("document.querySelector('.plugin-app iframe')?.src??''"))?.[1]), 'its page')
  const mine = await inside(web, own, visit)
  checked(mine, undefined, 'computer')
  const file = saved(session.defaultSession)
  assert.equal(await inside(web, own, download), 'asked')
  assert.deepEqual(await file, ['completed', '账目 一月.csv', '日期,金额\n一月,12'])
  await shot('1-app')

  // The page of a project, in a frame like the one the workspace makes.
  const show = (contents) => contents.executeJavaScript(`window.desktop.plugins.openProject(false).then(page=>{const f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts allow-forms allow-pointer-lock');f.src=page.base+'ui/'+page.page;f.style.cssText='position:fixed;inset:0;z-index:99';document.body.append(f);return page})`)
  assert.deepEqual((await run('window.desktop.plugins.projectKinds()')).map((k) => [k.key, k.kind, k.suffix]), [['user:ledger', 'book', '.ledger']])
  const page = await show(web)
  assert.equal(page.project, true)
  const seen = await inside(web, page.token, visit)
  checked(seen, root, 'computer')
  assert.equal(seen.who.pid, mine.who.pid, 'one process for all of its pages')
  assert.equal((await run('window.desktop.plugins.status()'))['user:ledger'].pages, 3)
  // Nothing but its own program is within reach.
  assert.deepEqual(await inside(web, page.token, `Promise.all([fetch(${JSON.stringify('http://127.0.0.1:1/')}),fetch(bohu.server.url('who').replace(/\\/[a-f0-9]{48}\\//,'/${own}/'))].map(p=>p.then(()=>'reached',()=>'refused')))`), ['refused', 'refused'])

  // On the phone, everything through the phone's own address.
  await run('window.desktop.phone.enable(true)')
  let link
  await until(async () => (link = (await run('window.desktop.phone.status()')).link), 'address for the phone')
  phone = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { partition: 'phone', backgroundThrottling: false } })
  const there = phone.webContents, onPhone = (code) => there.executeJavaScript(code)
  there.setUserAgent(phoneAgent)
  await there.loadURL('about:blank'); there.debugger.attach('1.3')
  await there.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  void there.loadURL(link).catch(() => {})
  await until(async () => (await run('window.desktop.phone.status()')).requests.length, 'pairing')
  await run('window.desktop.phone.status().then(s=>window.desktop.phone.answer(s.requests[0].id,true))')
  await until(() => onPhone("!!document.querySelector('.phone-tabs')"), 'phone')
  await onPhone("document.querySelector('.phone-tabs [data-tab=more]').click()")
  await until(() => onPhone("(b=>b&&(b.click(),true))([...document.querySelectorAll('.phone-plugins button')].find(b=>b.innerText.includes('账本')))"), 'listed on the phone')
  let away
  await until(async () => (away = /plugin\/([a-f0-9]+)\/ui\//.exec(await onPhone("document.querySelector('.plugin-app iframe')?.src??''"))?.[1]), 'its page on the phone')
  const far = await inside(there, away, visit)
  checked(far, undefined, 'phone')
  assert.ok((await inside(there, away, 'address')).startsWith(new URL(link).origin + '/plugin/'), 'not an address of the computer itself')
  const got = saved(session.fromPartition('phone'))
  assert.equal(await inside(there, away, download), 'asked')
  assert.deepEqual(await got, ['completed', '账目 一月.csv', '日期,金额\n一月,12'])
  await shot('2-phone', there)
  const onTheGo = await show(there)
  checked(await inside(there, onTheGo.token, visit), root, 'phone')

  // At its address while it is written, in any other browser.
  const key = await run(`window.desktop.plugins.link(${JSON.stringify(join(tmp, 'source'))})`)
  await run(`window.desktop.plugins.enable(${JSON.stringify(key)},true,['process'],{opens:[]})`)
  const browser = new BrowserWindow({ show: false, webPreferences: { partition: 'other-browser' } })
  await browser.loadURL(await run(`window.desktop.plugins.devUrl(${JSON.stringify(key)})`))
  const written = await inside(browser.webContents, '/ui/', visit)
  checked(written, undefined, 'computer')
  assert.notEqual(written.who.pid, mine.who.pid, 'the one that is written is another plugin')
  const direct = saved(session.fromPartition('other-browser'))
  await inside(browser.webContents, '/ui/', download)
  assert.deepEqual((await direct)[2], '日期,金额\n一月,12')
  browser.destroy()

  // Another project ends the pages of this one and what they have open. The others go on.
  await run(`window.desktop.setRoot(${JSON.stringify(other)})`)
  await until(() => frame(web, page.token)?.executeJavaScript('window.ended'), 'the socket of the old project')
  assert.equal(await inside(web, own, 'ended'), false)
  // Switched off, it is gone at once: on the phone as well.
  const held = frame(there, away)
  await run("window.desktop.plugins.permit('user:ledger','process',false)")
  await until(() => !alive(mine.who.pid), 'the program')
  await until(async () => !frame(there, away) || await held.executeJavaScript('window.ended'), 'the socket on the phone')
  await run("window.desktop.plugins.permit('user:ledger','process',true)")
  await until(async () => (await run('window.desktop.plugins.status()'))['user:ledger'].backend === 'running', 'and back')
  // Ends with the client, and has time to put things away.
  rmSync(join(profile, 'plugin-data/user.ledger/server/saved'), { force: true })
  app.once('will-quit', () => {
    try { assert.ok(existsSync(join(profile, 'plugin-data/user.ledger/server/saved')), 'it was not asked to end'); assert.ok(!alive(written.who.pid)); console.log('PASS page, project, upload, range, events, socket, download, phone, written, other project, switched off, quit') }
    catch (error) { console.error(error); app.exit(1) }
  })
  app.quit()
}
const fail = (error) => { console.error(error, '\nat: ' + step); app.exit(1) }
setTimeout(() => fail(Error('Test timed out at: ' + step)), 120000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).catch(fail))
})
require('../out/main/index.js')
