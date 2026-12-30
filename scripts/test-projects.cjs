// npm run build && node_modules/.bin/electron scripts/test-projects.cjs
// Projects from one place: made where the user wants them, listed by what they are, and shown by the canvas or by a plugin.
const { app, nativeTheme, dialog, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { cpSync, mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-projects-')))
const profile = join(tmp, 'profile'), first = join(tmp, '灯塔短片'), place = join(tmp, '工作'), own = join(profile, 'plugins')
for (const dir of [own, first, place]) mkdirSync(dir, { recursive: true })
writeFileSync(join(first, '剧本.md'), '# 开场')
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root: first }))
cpSync(join(__dirname, '../tests/fixtures/ledger'), join(own, 'ledger'), { recursive: true })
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
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim()===${JSON.stringify(text)}||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const fill = (selector, text) => run(`((e)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector(${JSON.stringify(selector)}))`)
  const inside = async (code, contents = web) => { for (const f of contents.mainFrame.framesInSubtree) if (f !== contents.mainFrame && /\/ui\//.test(f.url)) { const v = await Promise.race([f.executeJavaScript(code).catch(() => undefined), wait(800)]); if (v) return v } }
  const view = () => run("['conversation','split','workspace'].find(v=>document.querySelector('.wb').classList.contains('view-'+v))")
  const rows = () => run("[...document.querySelectorAll('.project-open')].map(b=>b.title.split('/').at(-1))")
  const open = (name) => click(`([...document.querySelectorAll('.project-open')].find(b=>b.title.split('/').at(-1)===${JSON.stringify(name)}))`)
  let picks = []
  dialog.showOpenDialog = async () => { const next = picks.shift(); return next ? { canceled: false, filePaths: [next] } : { canceled: true, filePaths: [] } }

  // One entry for projects, none for a conversation without one.
  await until(() => run("!!document.querySelector('.open-project')"), 'sidebar')
  assert.equal(await run("document.querySelector('.open-project').innerText.trim()"), '新建项目')
  assert.ok(!await run("[...document.querySelectorAll('.wb-sidebar>button')].some(b=>b.innerText.trim()==='新建会话')"))
  assert.ok(await run("getComputedStyle(document.querySelector('[data-current=true] .project-add')).opacity==='1'"))
  await until(() => run("[...document.querySelectorAll('.plugin-line')].length===1&&window.desktop.plugins.list().then(l=>l.some(p=>p.id==='ledger'))"), 'plugin found')
  // A plugin that nobody agreed to offers nothing.
  await click('.open-project')
  await until(() => run("!!document.querySelector('.new-project[open]')"), 'form')
  assert.equal(await run("!!document.querySelector('.project-kinds')"), false)
  await click(named('.new-project button', '关闭'))
  await run("window.desktop.plugins.list().then(l=>l.find(p=>p.id==='ledger')).then(p=>window.desktop.plugins.enable(p.key,true,p.permissions,{opens:p.opens}))")
  await shot('p1-sidebar')

  // An ordinary one, in a place the user chose.
  await click('.open-project')
  await until(() => run("document.querySelectorAll('.new-project [name=project-kind]').length===2"), 'two kinds')
  picks = [place]
  await click(named('.new-project button', '更改位置'))
  await until(() => run(`document.querySelector('.project-place code').title===${JSON.stringify(place)}`), 'place')
  await fill('.new-project input:not([type=radio])', '海岛日记')
  await click('.new-project button.primary')
  await until(async () => (await rows())[0] === '海岛日记', 'opened')
  assert.ok(existsSync(join(place, '海岛日记')))
  await until(() => run("!document.querySelector('.new-project')"), 'form is gone')
  const usual = await view()

  // One of the plugin: its page is the project.
  await click('.open-project')
  await click("(document.querySelectorAll('.new-project [name=project-kind]')[1])")
  await fill('.new-project input:not([type=radio])', '拍摄流水')
  await shot('p2-form')
  assert.equal(await run("document.querySelector('.project-place code').innerText"), join(place, '拍摄流水'), 'the last place is offered again')
  await click('.new-project button.primary')
  await until(() => inside("document.querySelector('h1').textContent==='拍摄流水'"), 'page')
  assert.deepEqual(JSON.parse(readFileSync(join(place, '拍摄流水/.bohu/project.json'), 'utf8')), { version: 1, plugin: 'ledger', kind: 'book', file: '拍摄流水.ledger' })
  await until(async () => await view() === 'workspace', 'nothing beside it')
  assert.ok(await run("!!document.querySelector('[data-current=true] .project-kind')"), 'the list shows what it is')
  await inside("(document.querySelector('input').value='盒饭 40',document.querySelector('form').requestSubmit(),1)")
  await until(() => inside("document.querySelector('li')?.textContent==='盒饭 40'"), 'written')
  assert.equal(readFileSync(join(place, '拍摄流水/拍摄流水.ledger'), 'utf8'), '盒饭 40\n')
  await shot('p3-page')
  // Its files, and back.
  await click(named('.project-page>header button', '查看项目文件'))
  await until(() => run("document.querySelector('.project-page').hidden&&!!document.querySelector('.project-return')"), 'files')
  await shot('p4-files')
  await inside('window.kept=1')
  await click('.project-return')
  await until(() => run("!document.querySelector('.project-page').hidden"), 'back on the page')
  assert.equal(await inside('window.kept'), 1)
  // The conversation beside it.
  await click('.project-page .wb-open-chat')
  await until(async () => await view() === 'split', 'conversation beside it')
  await shot('p5-split')

  // The ordinary one looks as before, and the way back leads to the page again.
  await open('海岛日记')
  await until(() => run("!document.querySelector('.project-page')"), 'canvas again')
  await wait(200)
  assert.equal(await view(), usual)
  await open('拍摄流水')
  await until(() => inside("document.querySelector('li')?.textContent==='盒饭 40'"), 'still there')
  await until(async () => await view() === 'workspace', 'the page alone again')

  // A file from somewhere else.
  mkdirSync(join(tmp, '旧账')); writeFileSync(join(tmp, '旧账/去年.ledger'), '车费 12\n')
  picks = [join(tmp, '旧账/去年.ledger')]
  await click('.open-project')
  await click("(document.querySelectorAll('.new-project [name=project-kind]')[1])")
  await click(named('.new-project button', '打开已有的 .ledger 文件'))
  await until(() => inside("document.querySelector('li')?.textContent==='车费 12'"), 'opened from its file')

  // Still listed after a start, although none of them has a conversation.
  const before = (await rows()).sort()
  await run("localStorage.removeItem('workbench-projects');location.reload()")
  await until(async () => JSON.stringify((await rows()).sort()) === JSON.stringify(before), 'the same list after a reload')
  assert.deepEqual(before, ['拍摄流水', '旧账', '海岛日记', '灯塔短片'].sort())
  await until(() => inside("document.querySelector('li')?.textContent==='车费 12'"), 'its page after a reload')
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
  await until(() => inside("document.querySelector('li')?.textContent==='车费 12'", there), 'the page on the phone')
  await shot('p6-phone', there)
  assert.deepEqual((await onPhone("window.desktop.projects.list([],[]).then(l=>l.map(i=>i.path.split('/').at(-1)))")).sort(), ['拍摄流水', '旧账'], 'a phone sees what it may open')
  for (const call of ["create('/tmp','x')", "remove('/tmp')", "adopt('/tmp/x','ledger/book')"]) await assert.rejects(onPhone('window.desktop.projects.' + call), /请在电脑上操作/, call)

  // Without the plugin it is a folder, and says what is missing.
  await run("window.desktop.plugins.enable('user:ledger',false)")
  await until(() => run("!document.querySelector('.project-page')&&document.querySelector('.wb-content>.plugin-note')?.innerText.includes('流水账')"), 'without the plugin')
  await shot('p7-missing')
  console.log('PASS new, place, plugin page, files, conversation, from a file, list, phone, without the plugin')
}
const fail = (error) => { console.error('FAIL at: ' + step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 150000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
