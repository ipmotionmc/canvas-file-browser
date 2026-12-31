// npm run build && node_modules/.bin/electron scripts/test-projects.cjs
// Projects from one place: made where the user wants them, listed by what they are, and shown by the canvas or by a plugin.
const { app, nativeTheme, dialog, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createServer } = require('node:http')
const { cpSync, mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-projects-')))
const profile = join(tmp, 'profile'), first = join(tmp, '灯塔短片'), place = join(tmp, '工作'), own = join(profile, 'plugins')
for (const dir of [own, first, place]) mkdirSync(dir, { recursive: true })
writeFileSync(join(first, '剧本.md'), '# 开场')
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root: first }))

// Published the way a repository of its own does it: packed for this system, signed with a key of its own.
const cdn = join(tmp, 'cdn'), platform = process.platform + '-' + process.arch
mkdirSync(cdn)
const publish = (version) => {
  const dir = join(tmp, 'build', version)
  cpSync(join(__dirname, '../tests/fixtures/flow'), dir, { recursive: true })
  writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(dir, 'plugin.json'), 'utf8')), version }))
  return execFileSync('node', ['--experimental-transform-types', '--import', './tests/register.mjs', '--input-type=module', '-e', `
    import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
    import { existsSync, readFileSync, writeFileSync } from 'node:fs'
    const { pack } = await import('./scripts/release/pluginPackage.mjs'), { contents } = await import('./src/main/plugins/store.ts')
    const [cdn, dir, version, platform] = process.argv.slice(-4), file = cdn + '/../key.pem', data = pack(dir, 'flow')
    if (!existsSync(file)) writeFileSync(file, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }))
    const key = createPrivateKey(readFileSync(file)), before = existsSync(cdn + '/index.json') ? JSON.parse(readFileSync(cdn + '/index.json', 'utf8')) : { serial: 0, releases: [] }
    writeFileSync(cdn + '/' + version + '-' + platform + '.tgz', data)
    const list = { kind: 'bohu-plugin', id: 'flow', serial: before.serial + 1, releases: [{ version, app: '0.1.0', permissions: [], opens: ['*.ledger'], platforms: { [platform]: { size: data.length, sha256: createHash('sha256').update(data).digest('hex'), content: (await contents(dir)).digest } } }, ...before.releases] }
    writeFileSync(cdn + '/index.json', JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), key).toString('base64') }))
    process.stdout.write(createPublicKey(key).export({ type: 'spki', format: 'pem' }))`, cdn, dir, version, platform], { cwd: join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}
const publicKey = publish('0.1.0'), asked = []
const server = createServer((req, res) => { const name = req.url.split('?')[0].slice(1), file = join(cdn, name); asked.push(name); if (existsSync(file)) res.end(readFileSync(file)); else res.writeHead(404).end() })
app.setPath('userData', profile); app.setPath('sessionData', profile); app.setPath('documents', tmp); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = 'light'
process.env.HOME = process.env.USERPROFILE = tmp

let step = 'start', phone
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note) => { step = note; for (let n = 0; n < 240; n++) { if (await Promise.race([Promise.resolve().then(work).catch(() => false), wait(3000)])) return; await wait(50) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,1500)')) }
  const shot = async (name, from = web) => { if (process.env.BOHU_TEST_SHOT) { await wait(600); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await from.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const click = async (selector) => { const e = selector.startsWith('(') ? selector : `document.querySelector(${JSON.stringify(selector)})`; await until(() => run(`!!(${e})`), step + ', then ' + selector); await run(`(${e}).click()`) }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim().split("\\n")[0]===${JSON.stringify(text)}||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const fill = (selector, text) => run(`((e)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector(${JSON.stringify(selector)}))`)
  const inside = async (code, contents = web) => { for (const f of contents.mainFrame.framesInSubtree) if (f !== contents.mainFrame && /\/ui\//.test(f.url)) { const v = await Promise.race([f.executeJavaScript(code).catch(() => undefined), wait(800)]); if (v) return v } }
  const view = () => run("['conversation','split','workspace'].find(v=>document.querySelector('.wb').classList.contains('view-'+v))")
  const rows = () => run("[...document.querySelectorAll('.project-open')].map(b=>b.title.split('/').at(-1))")
  const open = (name) => click(`([...document.querySelectorAll('.project-open')].find(b=>b.title.split('/').at(-1)===${JSON.stringify(name)}))`)
  const make = async (kind) => { await click('.open-project'); if (kind !== '新建空白项目') await click('.canvas-menu [data-command^="of:"]'); await click(named('.canvas-menu [role=menuitem]', kind)) }
  let picks = [], saves = []
  dialog.showOpenDialog = async () => { const next = picks.shift(); return next ? { canceled: false, filePaths: [next] } : { canceled: true, filePaths: [] } }

  dialog.showSaveDialog = async () => { const next = saves.shift(); return next ? { canceled: false, filePath: next } : { canceled: true } }

  // One entry for projects, none for a conversation without one.
  await until(() => run("!!document.querySelector('.open-project')"), 'sidebar')
  assert.equal(await run("document.querySelector('.open-project').innerText.trim()"), '新建项目')
  assert.ok(!await run("[...document.querySelectorAll('.wb-sidebar>button')].some(b=>b.innerText.trim()==='新建会话')"))
  assert.ok(await run("getComputedStyle(document.querySelector('[data-current=true] .project-add')).opacity==='1'"))
  // Nothing to choose from, so the button leads straight to the folders of this computer.
  assert.ok(!await run("!!document.querySelector('.open-project-more')"))
  mkdirSync(join(place, '海岛日记'))
  picks = [join(place, '海岛日记')]
  await click('.open-project')
  await until(async () => (await rows())[0] === '海岛日记', 'opened')
  assert.deepEqual([saves, picks], [[], []])
  const usual = await view()
  assert.equal(await run("!!document.querySelector('.wb-content>.plugin-note')"), false, 'an ordinary project misses nothing')
  await shot('p0-plain')

  // The plugin is offered. It says what it will be able to do, and is fetched only after that.
  await click('.plugin-line .plugin-all')
  await until(() => run("document.querySelector('.plugin-offer')?.innerText.includes('流水账')"), 'offered')
  await click(named('.plugin-offer button', '安装'))
  await until(() => run("document.querySelector('.offer-consent')?.innerText.includes('*.ledger')"), 'what it asks for')
  assert.ok(!asked.some((name) => name.endsWith('.tgz')))
  await shot('p0-offer')
  await click('.offer-consent button.primary')
  await until(() => run("!document.querySelector('.plugin-offer')&&[...document.querySelectorAll('.plugin-card')].some(c=>c.innerText.includes('流水账')&&c.querySelector('[role=switch]'))"), 'installed')
  assert.ok(existsSync(join(own, 'flow/plugin.json')))
  await click(named('.plugin-center header button', '关闭'))
  await until(() => run("!!document.querySelector('.open-project-more')"), 'now there is a choice')
  await click('.open-project')
  await until(() => run("!!document.querySelector('.canvas-menu')"), 'menu')
  assert.deepEqual(await run("[...document.querySelectorAll('.canvas-menu [role=menuitem]')].map(b=>b.querySelector('span').firstChild.textContent)"), ['新建空白项目', '打开已有的文件夹', '流水账'])
  await click('.canvas-menu [data-command^="of:"]')
  await until(() => run("document.querySelectorAll('.canvas-menu').length===2"), 'what the plugin offers')
  assert.deepEqual(await run("[...document.querySelectorAll('.canvas-menu')].at(-1).innerText.split('\\n').filter((_,i)=>i%2===0)"), ['新建流水账', '打开已有的文件'])
  await shot('p1-menu')
  await run("document.querySelector('.canvas-menu-layer').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))")

  // One of the plugin: one window asks for its name and place, and its page is the project.
  saves = [null, join(place, '海岛日记'), join(place, '拍摄流水')]
  await make('新建流水账'); await wait(200)
  assert.equal((await rows())[0], '海岛日记', 'nothing happens when the window is closed')
  await make('新建流水账')
  await until(() => run("document.body.innerText.includes('已有「海岛日记」')"), 'told that the name is taken')
  await make('新建流水账')
  await until(() => inside("document.querySelector('h1').textContent==='拍摄流水'"), 'page')
  assert.deepEqual(JSON.parse(readFileSync(join(place, '拍摄流水/.bohu/project.json'), 'utf8')), { version: 1, plugin: 'flow', kind: 'book', file: '拍摄流水.ledger' })
  assert.equal(await view(), usual, 'the conversation stays the way it was')
  assert.ok(await run("!!document.querySelector('[data-current=true] .project-kind')"), 'the list shows what it is')
  assert.ok(await run("!document.querySelector('[data-current=true] :is(.project-sessions,.project-fold,.project-count)')"), 'in one line while there is no conversation')
  // No folders and no canvas, only the plugin's things.
  const bar = () => run("[...document.querySelectorAll('.wb-tab-row [role=tab],.wb-tab-row .project-home')].map(b=>(b.matches('[aria-selected=true],[aria-current]')?'*':'')+b.innerText.trim()).join(' ')")
  assert.ok(await run("!document.querySelector('.wb-tab-row :is(#directory-bar,.view-choice,.create-actions,.project-search-open)')"))
  assert.equal(await bar(), '*全部账目')
  const enter = async (line) => { await inside(`(document.querySelector('input').value=${JSON.stringify(line)},document.querySelector('form').requestSubmit(),1)`); await until(() => inside(`!document.querySelector('#one').hidden&&document.querySelector('h2').textContent===${JSON.stringify(line)}`), 'opened ' + line) }
  await enter('盒饭 40')
  assert.equal(readFileSync(join(place, '拍摄流水/拍摄流水.ledger'), 'utf8'), '盒饭 40\n')
  assert.equal(await bar(), '全部账目 *盒饭')
  await click('.project-home')
  await until(() => inside("!document.querySelector('#all').hidden&&document.querySelector('li').textContent==='盒饭 40'"), 'all of it')
  await shot('p3-page')
  await enter('打车 12')
  assert.equal(await bar(), '全部账目 盒饭 *打车')
  await inside('window.kept=1')
  await click(named('.wb-file-tabs [role=tab]', '盒饭'))
  await until(() => inside("document.querySelector('h2').textContent==='盒饭 40'"), 'the other one')
  assert.equal(await inside('window.kept'), 1, 'one page for all of them')
  await click('.wb-tab-row button[title="更多"]')
  assert.deepEqual(await run("[...document.querySelectorAll('.canvas-menu [role=menuitem]')].map(b=>b.textContent)"), ['重新载入', process.platform === 'darwin' ? '在 Finder 中打开' : '在资源管理器中打开', '详情与权限'])
  await run("document.querySelector('.canvas-menu-layer').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))")
  // What is selected there goes with the next message, unless it is left out.
  if (await view() !== 'split') await click('.wb-open-chat')
  await inside("(document.querySelector('#pick').click(),1)")
  await until(() => run("document.querySelector('.agent-context')?.innerText.trim()==='已选 1 笔'"), 'what is selected')
  assert.ok(await run("document.querySelector('.agent-welcome').innerText.includes('把这个月的花费按类别列出来')"))
  await shot('p5-split')
  await click('.agent-context button')
  await until(() => run("!document.querySelector('.agent-context')"), 'left out')
  // Gone there, gone here.
  await inside("(document.querySelector('#drop').click(),1)")
  await until(async () => await bar() === '全部账目 *打车', 'its tab as well')
  await click(named('.wb-file-tabs button', '关闭 打车'))
  await until(async () => await bar() === '*全部账目', 'all closed')
  await click(named('.wb-tab-row button', '全部账目'))
  await inside("(document.querySelector('li button').click(),1)")
  await until(async () => await bar() === '全部账目 *打车', 'open again')

  // The ordinary one looks as before, and coming back finds the same tabs.
  await open('海岛日记')
  await until(() => run("!document.querySelector('.project-page')&&!!document.querySelector('.wb-tab-row #directory-bar')"), 'canvas again')
  assert.equal(await view(), usual)
  await open('拍摄流水')
  await until(() => inside("document.querySelector('h2').textContent==='打车 12'"), 'still there')
  assert.equal(await bar(), '全部账目 *打车')

  // A file from somewhere else.
  mkdirSync(join(tmp, '旧账')); writeFileSync(join(tmp, '旧账/去年.ledger'), '车费 12\n')
  picks = [join(tmp, '旧账/去年.ledger')]
  await make('打开已有的文件')
  await until(() => inside("document.querySelector('h2').textContent==='车费 12'"), 'opened from its file, with the first thing in it')

  // Still listed after a start, although none of them has a conversation.
  const before = (await rows()).sort()
  await run("localStorage.removeItem('workbench-projects');location.reload()")
  await until(async () => JSON.stringify((await rows()).sort()) === JSON.stringify(before), 'the same list after a reload')
  assert.deepEqual(before, ['拍摄流水', '旧账', '海岛日记', '灯塔短片'].sort())
  await until(() => inside("document.querySelector('h2').textContent==='车费 12'"), 'its page after a reload')
  // Out of the list. The folder stays.
  await run(`(()=>{const r=[...document.querySelectorAll('.project-line')].find(l=>l.querySelector('.project-open').title.endsWith('海岛日记'));r.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:80,clientY:300}))})()`)
  await click("([...document.querySelectorAll('.canvas-menu [role=menuitem]')].find(b=>b.textContent==='从列表移除'))")
  await until(async () => !(await rows()).includes('海岛日记'), 'removed')
  assert.ok(existsSync(join(place, '海岛日记')))

  // On a phone: the same projects, the page in place of the canvas.
  await run('window.desktop.phone.enable(true)')
  let link
  await until(async () => (link = (await run('window.desktop.phone.status()')).link), 'address for the phone')
  phone = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { partition: 'phone', backgroundThrottling: false } })
  const there = phone.webContents, onPhone = (code) => there.executeJavaScript(code)
  there.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1')
  await there.loadURL('about:blank'); there.debugger.attach('1.3')
  await there.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  void there.loadURL(link).catch(() => {})
  await until(async () => (await run('window.desktop.phone.status()')).requests.length, 'pairing')
  await run("window.desktop.phone.status().then(s=>window.desktop.phone.answer(s.requests[0].id,true))")
  await until(() => onPhone("!!document.querySelector('.phone-tabs')"), 'phone')
  await onPhone("document.querySelector('.phone-tabs [data-tab=canvas]').click()")
  await until(() => inside("document.querySelector('h2').textContent==='车费 12'", there), 'the page on the phone')
  assert.deepEqual(await onPhone("[document.querySelector('.project-title').innerText,...[...document.querySelectorAll('.phone-tabs button')].map(b=>b.innerText.trim())]"), ['车费', '对话', '流水账', '更多'])
  await shot('p6-phone', there)
  await onPhone("document.querySelector('.phone-back').click()")
  await until(() => inside("!document.querySelector('#all').hidden", there), 'all of it on the phone')
  await until(() => onPhone("document.querySelector('.project-title').innerText==='旧账'&&!document.querySelector('.wb-tab-row .phone-back')"), 'its name on the phone')
  await shot('p6-phone-all', there)
  assert.deepEqual((await onPhone("window.desktop.projects.list([],[]).then(l=>l.map(i=>i.path.split('/').at(-1)))")).sort(), ['拍摄流水', '旧账'], 'a phone sees what it may open')
  for (const call of ["create('flow/book')", "remove('/tmp')", "adopt('flow/book')"]) await assert.rejects(onPhone('window.desktop.projects.' + call), /请在电脑上操作|需要在客户端中使用/, call)

  // A new version waits until its page is closed, on every device.
  publish('0.2.0')
  await run('window.desktop.plugins.checkOffers()')
  const version = () => JSON.parse(readFileSync(join(own, 'flow/plugin.json'), 'utf8')).version
  await wait(500)
  assert.equal(version(), '0.1.0')
  phone.destroy()
  await run('window.desktop.phone.enable(false)')
  await open('灯塔短片')
  await until(() => version() === '0.2.0', 'updated once nobody uses it')
  await open('旧账')
  await until(() => inside("document.querySelector('h2').textContent==='车费 12'"), 'the new version opens it')

  // Without the plugin it is a folder, and says what is missing.
  await run("window.desktop.plugins.enable('user:flow',false)")
  await until(() => run("!document.querySelector('.project-page')&&document.querySelector('.wb-content>.plugin-note')?.innerText.includes('流水账')"), 'without the plugin')
  await shot('p7-missing')
  console.log('PASS install, new, place, plugin page, tabs, conversation, from a file, list, phone, update, without the plugin')
}
const fail = (error) => { console.error('FAIL at: ' + step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 150000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
server.listen(0, '127.0.0.1', () => {
  process.env.BOHU_PLUGIN_OFFERS = JSON.stringify([{ id: 'flow', name: '流水账', about: '一个项目就是一本账', color: '#b0692b', origin: `http://127.0.0.1:${server.address().port}/`, publicKey }])
  require('../out/main/index.js')
})
