// BOHU_TABLES_PLUGIN=<folder with the .tgz of this system> node_modules/.bin/electron scripts/test-tables-plugin.cjs
// The real tables plugin, built in the repository of Xinghan (tools/bohu-plugin), from its signed list to a table on a phone.
const { app, nativeTheme, dialog, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync, execSync } = require('node:child_process')
const { createServer } = require('node:http')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, cpSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const from = process.env.BOHU_TABLES_PLUGIN, platform = process.platform + '-' + process.arch, archive = from && readdirSync(from).find((name) => name.endsWith('-' + platform + '.tgz'))
if (!archive) { console.error('BOHU_TABLES_PLUGIN needs a folder with the archive for ' + platform); process.exit(1) }
const version = archive.slice(0, -('-' + platform + '.tgz').length)
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-tables-'))), profile = join(tmp, 'profile'), first = join(tmp, '灯塔短片'), cdn = join(tmp, 'cdn'), home = join(tmp, 'home')
for (const dir of [profile, first, cdn, home]) mkdirSync(dir, { recursive: true })
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root: first }))
cpSync(join(from, archive), join(cdn, archive))
execFileSync('tar', ['xzf', join(cdn, archive), '-C', cdn])
const publicKey = execFileSync('node', ['--experimental-transform-types', '--import', './tests/register.mjs', '--input-type=module', '-e', `
  import { createHash, generateKeyPairSync, sign } from 'node:crypto'
  import { readFileSync, writeFileSync } from 'node:fs'
  const { contents } = await import('./src/main/plugins/store.ts'), { requiredPermissions, opensOf, lintManifest } = await import('./src/core/plugins.ts')
  const [cdn, archive, version, platform] = process.argv.slice(-4), data = readFileSync(cdn + '/' + archive), dir = cdn + '/xinghan', { digest, files } = await contents(dir)
  const { manifest, problems } = lintManifest(JSON.parse(readFileSync(dir + '/plugin.json', 'utf8')), (path) => files.has(path))
  if (!manifest || problems.length) throw Error(problems.join())
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const list = { kind: 'bohu-plugin', id: 'xinghan', serial: 1, releases: [{ version, app: '0.1.0', permissions: requiredPermissions(manifest), opens: opensOf(manifest), platforms: { [platform]: { size: data.length, sha256: createHash('sha256').update(data).digest('hex'), content: digest } } }] }
  writeFileSync(cdn + '/index.json', JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), privateKey).toString('base64') }))
  process.stdout.write(publicKey.export({ type: 'spki', format: 'pem' }))`, cdn, archive, version, platform], { cwd: join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const server = createServer((req, res) => { const file = join(cdn, req.url.split('?')[0].slice(1)); if (existsSync(file)) res.end(readFileSync(file)); else res.writeHead(404).end() })
app.setPath('userData', profile); app.setPath('sessionData', profile); app.setPath('documents', tmp); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = 'light'
process.env.HOME = process.env.USERPROFILE = home

let step = 'start', phone
const said = []
/** The programs of this plugin that were started from this profile. */
const programs = () => process.platform === 'win32' ? [] : execSync('ps -axo pid=,command=').toString().split('\n').filter((line) => line.includes(join(profile, 'plugin-runtime')) && /\/bin\/[^/]+\/xinghan/.test(line)).map((line) => +line.trim().split(' ')[0])
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  web.on('console-message', (e) => { if (e.level === 'error' || /Content Security|Refused/.test(e.message)) said.push(e.message.slice(0, 300)) })
  const until = async (work, note, tries = 400) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([Promise.resolve().then(work).catch(() => false), wait(3000)])) return; await wait(50) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,800)') + '\npage: ' + await inside('document.body.innerText.slice(0,1200)')) }
  const shot = async (name, from = web) => { if (process.env.BOHU_TEST_SHOT) { await wait(900); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await from.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const click = async (selector) => { const e = selector.startsWith('(') ? selector : `document.querySelector(${JSON.stringify(selector)})`; await until(() => run(`!!(${e})`), step + ', then ' + selector); await run(`(${e}).click()`) }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim()===${JSON.stringify(text)}||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const page = (contents = web) => contents.mainFrame.framesInSubtree.find((f) => f !== contents.mainFrame && /\/ui\//.test(f.url))
  const inside = async (code, contents = web) => { const f = page(contents); return f && Promise.race([f.executeJavaScript(code).catch((e) => { step += ' [' + e.message + ']' }), wait(5000)]) }
  /** As the page does it: to its program, without knowing where that is. */
  const ask = (path, body) => inside(`fetch(bohu.server.url(${JSON.stringify(path)}),${JSON.stringify(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })}).then(async r=>({status:r.status,body:await r.json().catch(()=>null)}))`)
  const open = (name) => click(`([...document.querySelectorAll('.project-open')].find(b=>b.title.split('/').at(-1)===${JSON.stringify(name)}))`)
  let saves = []
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: saves.shift() })

  await until(() => run("!!document.querySelector('.open-project')"), 'sidebar')
  await click('.plugin-line .plugin-all')
  await click(named('.plugin-offer button', '安装'))
  await until(() => run("document.querySelector('.offer-consent')?.innerText.includes('运行本机程序')"), 'what it asks for')
  await shot('t1-consent')
  await click('.offer-consent button.primary')
  await until(() => run("!document.querySelector('.plugin-offer')&&!!document.querySelector('.open-project-more')"), 'installed')
  await shot('t2-installed')
  assert.deepEqual(programs(), [], 'nothing runs before there is a project')

  saves = [join(tmp, '拍摄排期')]
  await click(named('.plugin-center header button', '关闭'))
  const from = Date.now()
  await click('.open-project')
  await click(named('.canvas-menu [role=menuitem]', '多维表格'))
  await until(() => existsSync(join(tmp, '拍摄排期/拍摄排期.shing')), 'file')
  await until(() => inside("!!document.querySelector('canvas,[role=grid],.ag-root')"), 'table', 600)
  console.log('from the click to the table:', Date.now() - from, 'ms')
  assert.equal(programs().length, 1)
  await wait(1500)
  await shot('t3-table')
  console.log('page:', JSON.stringify(await inside('document.body.innerText.slice(0,500)')))
  await run("document.querySelector('.project-page .wb-open-chat').click()")
  await wait(500); await shot('t4-split')

  const mine = (await ask('bohu/open', {})).body.id, rows = async (id) => { const { status, body } = await ask('v1/ai/projects/' + id + '/tables'); if (status !== 200) return status; const table = (body.tables ?? body)[0]; return { table: table.id ?? table.nodeId, all: (await ask('v1/ai/projects/' + id + '/tables/' + (table.id ?? table.nodeId) + '/rows')).body } }
  const before = await rows(mine), size = (r) => (r.all.rows ?? r.all.records ?? r.all).length
  const added = await ask('v1/ai/projects/' + mine + '/tables/' + before.table + '/rows', { data: {} })
  assert.ok(added.status < 300, JSON.stringify(added))
  assert.equal(size(await rows(mine)), size(before) + 1)

  // A second project in the same program, which cannot be reached from the first.
  saves = [join(tmp, '报价')]
  await click('.open-project')
  await click(named('.canvas-menu [role=menuitem]', '多维表格'))
  await until(() => existsSync(join(tmp, '报价/报价.shing')), 'second file')
  await until(() => inside("!!document.querySelector('canvas,[role=grid],.ag-root')"), 'second table', 600)
  assert.equal(programs().length, 1, 'one program for all')
  assert.notEqual((await ask('bohu/open', {})).body.id, mine)
  assert.equal(await rows(mine), 403, 'the page of one project does not reach another')
  await open('拍摄排期')
  await until(() => inside("!!document.querySelector('canvas,[role=grid],.ag-root')"), 'first again', 600)

  // Dark, and in English.
  await run(`localStorage.setItem('workbench.preferences.v1',JSON.stringify({theme:'dark',language:'en'}));dispatchEvent(new StorageEvent('storage',{key:'workbench.preferences.v1'}))`)
  await wait(1500); await shot('t5-dark')
  await run(`localStorage.setItem('workbench.preferences.v1',JSON.stringify({theme:'light',language:'zh-CN'}));dispatchEvent(new StorageEvent('storage',{key:'workbench.preferences.v1'}))`)

  // On a phone.
  await run('window.desktop.phone.enable(true)')
  let link
  await until(async () => (link = (await run('window.desktop.phone.status()')).link), 'address for the phone')
  phone = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { partition: 'phone', backgroundThrottling: false } })
  const there = phone.webContents, onPhone = (code) => there.executeJavaScript(code)
  there.on('console-message', (e) => { if (e.level === 'error' || /Content Security|Refused/.test(e.message)) said.push('phone: ' + e.message.slice(0, 300)) })
  there.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1')
  await there.loadURL('about:blank'); there.debugger.attach('1.3')
  await there.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  void there.loadURL(link).catch(() => {})
  await until(async () => (await run('window.desktop.phone.status()')).requests.length, 'pairing')
  await run("window.desktop.phone.status().then(s=>window.desktop.phone.answer(s.requests[0].id,true))")
  await until(() => onPhone("!!document.querySelector('.phone-tabs')"), 'phone')
  await onPhone("document.querySelector('.phone-tabs [data-tab=canvas]').click()")
  await until(() => inside("document.body.innerText.trim().length>20", there), 'the table on the phone', 600)
  await wait(2000); await shot('t6-phone', there)
  phone.destroy()

  // The window comes back, and so does the table.
  await run('window.old=1;location.reload()')
  await until(async () => await run('window.old===undefined') && run("!!document.querySelector('.project-page iframe')"), 'the window again')
  await until(() => inside("!!document.querySelector('canvas,[role=grid],.ag-root')"), 'after a reload', 600)
  assert.equal(size(await rows(mine)), size(before) + 1, 'what was written is still there')
  if (process.env.BOHU_TEST_HOLD) { console.log('HOLD', process.pid, programs().join()); await wait(60_000) }
  assert.ok(!existsSync(join(home, 'xinghan')), 'nothing beside the profile and the projects')
  console.log('home:', readdirSync(home).join(' ') || '(empty)', '| project:', readdirSync(join(tmp, '拍摄排期')).join(' '))
  console.log('said:', JSON.stringify([...new Set(said)].slice(0, 12), null, 1))
  console.log('PASS installed, created, two projects, dark, phone, reload')
}
const fail = (error) => { console.error('FAIL at: ' + step, error, [...new Set(said)].slice(0, 12)); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 240000)
app.on('quit', () => {
  const left = programs()
  console.log('left after the end:', left.length)
  for (const pid of left) try { process.kill(pid) } catch { /* Gone meanwhile. */ }
  rmSync(tmp, { recursive: true, force: true })
})
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.setSize(1440, 900)
  win.webContents.setBackgroundThrottling(false)
  // An ordinary end, so the program is told to put its things away.
  win.webContents.once('did-finish-load', () => test(win).then(() => app.quit(), fail))
})
server.listen(0, '127.0.0.1', () => {
  process.env.BOHU_PLUGIN_OFFERS = JSON.stringify([{ id: 'xinghan', name: '多维表格', about: '像数据库一样管理内容的表格：多种字段、视图、筛选、公式和关联。', color: '#2f7cf6', icon: readFileSync(join(cdn, 'xinghan/icon.svg'), 'utf8'), origin: `http://127.0.0.1:${server.address().port}/`, publicKey }])
  require('../out/main/index.js')
})
