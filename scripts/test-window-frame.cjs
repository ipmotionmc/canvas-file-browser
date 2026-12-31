// npm run build && node_modules/.bin/electron scripts/test-window-frame.cjs
// The top row as it is on Windows, where the system lays its three buttons over the end of it: on every page nothing to
// click may be below them. Works on any system, elsewhere with buttons of our own. BOHU_TEST_SHOT=<folder> keeps pictures,
// on Windows of the real screen. BOHU_TEST_THEME=dark.
const { app, nativeTheme, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const start = process.env.BOHU_TEST_START
if (!start) {
  app.dock?.hide()
  const code = ['welcome', 'project'].map((start) => spawnSync(process.execPath, [__filename], { stdio: 'inherit', timeout: 180_000, env: { ...process.env, BOHU_FRAME: 'windows', BOHU_TEST_START: start } }).status).find((status) => status !== 0)
  process.exit(code === undefined ? 0 : code ?? 1)
}
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-frame-'))), profile = join(tmp, 'profile'), root = join(tmp, '海岛日记'), plugin = join(profile, 'plugins/notes'), theme = process.env.BOHU_TEST_THEME || 'light'
for (const dir of [profile, root, plugin]) mkdirSync(dir, { recursive: true })
if (start === 'project') writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
writeFileSync(join(root, '脚本.md'), '# 海岛日记\n\n第一天。')
writeFileSync(join(root, '分镜.csv'), '镜号,画面\n1,港口\n2,灯塔\n')
writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({ id: 'notes', name: '随手记', version: '0.1.0', api: 1, app: { entry: 'index.html' } }))
writeFileSync(join(plugin, 'index.html'), '<!doctype html><script src="bohu.js"></script><link rel="stylesheet" href="bohu.css"><h1>随手记</h1>')
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = theme

// The buttons of Windows are not part of the page, so only the screen shows them. That needs a visible window.
const real = process.platform === 'win32'
const screenshot = (file) => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${file}')`], { stdio: 'ignore', timeout: 30_000 })
let step = 'start'
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note) => { step = note; for (let n = 0; n < 250; n++) { if (await Promise.resolve().then(work).catch(() => false)) return; await wait(40) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,400)')) }
  const click = async (at) => { await until(() => run(`!!document.querySelector(${JSON.stringify(at)})`), at); await run(`document.querySelector(${JSON.stringify(at)}).click()`) }
  const pages = []
  /** Whatever can be clicked and is on top there. The three buttons are 138 by 45 pixels. */
  const clear = async (name) => {
    await wait(500)
    const file = process.env.BOHU_TEST_SHOT && join(process.env.BOHU_TEST_SHOT, `frame-${theme}-${name}.png`)
    if (file && real) screenshot(file)
    else if (file) writeFileSync(file, (await web.capturePage(undefined, { stayHidden: true })).toPNG())
    const below = await run(`(() => {
      const left = innerWidth - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--window-controls')), out = [], own = document.querySelector('.window-controls')
      if (own) own.style.visibility = 'hidden'
      for (const e of document.querySelectorAll('button,a,input,select,textarea,[role=button],[role=tab],strong,h2')) {
        const r = e.getBoundingClientRect()
        if (!r.width || r.right <= left + .5 || r.top >= 45 || own?.contains(e)) continue
        const x = Math.max(r.left + 1, left + 1), hit = document.elementFromPoint(Math.min(x, innerWidth - 1), Math.max(r.top, 0) + Math.min(r.height, 45 - r.top) / 2)
        if (hit && (e === hit || e.contains(hit))) out.push((e.title || e.getAttribute('aria-label') || e.innerText || e.className) + ' ' + Math.round(r.left) + '-' + Math.round(r.right) + ' of ' + innerWidth)
      }
      if (own) own.style.visibility = ''
      return out
    })()`)
    assert.deepEqual(below, [], name); pages.push(name)
  }
  await until(() => run("document.documentElement.dataset.frame==='windows'"), 'frame')
  const room = parseFloat(await run("getComputedStyle(document.documentElement).getPropertyValue('--window-controls')"))
  console.log('room for the buttons:', room)
  assert.ok(real ? room > 90 && room < 200 : room === 138)
  assert.match(await run("getComputedStyle(document.documentElement).getPropertyValue('--window-symbols')"), /^#[0-9a-f]{6}$/i, 'a color that Windows understands')
  if (start === 'welcome') { await until(() => run("!!document.querySelector('.welcome-top')"), 'welcome'); await clear('welcome'); console.log('PASS welcome'); return }
  await until(() => run("!!document.querySelector('.plugin-line')"), 'client')
  await run("document.querySelector('.guide-close,.guide button[aria-label=关闭]')?.click()")
  await run("window.desktop.plugins.list().then(l=>{const p=l.find(p=>p.key==='user:notes');return window.desktop.plugins.enable(p.key,true,p.permissions,{opens:p.opens})}).then(()=>1)")
  assert.match(await run("document.querySelector('.open-search').title"), /Ctrl\+K/)
  await clear('three-columns')
  // The button for the sidebar does not move when it is used.
  const place = (at) => run(`(r=>[Math.round(r.left),Math.round(r.top+r.height/2)])(document.querySelector(${JSON.stringify(at)}).getBoundingClientRect())`)
  const open = await place('.wb-head button[title=收起侧边栏]')
  await click('.wb-head button[title=收起侧边栏]'); await clear('collapsed')
  assert.deepEqual(await place('.wb-reopen button'), open)
  await click('.wb-resize-workspace'); await clear('workspace'); await click('.wb-resize-workspace')
  await click('.wb-reopen button')
  await click('.plugin-line .plugin-all'); await until(() => run("!!document.querySelector('.plugin-center')"), 'plugins'); await clear('plugins')
  await run("[...document.querySelectorAll('.wb-sidebar>button')].find(b=>b.innerText.includes('技能中心')).click()"); await until(() => run("!!document.querySelector('.skill-page:not(.plugin-center)')"), 'skills'); await clear('skills')
  await run("document.querySelector('.plugin-fold[aria-expanded=false]')?.click()")
  await click('.plugin-items button'); await until(() => run("!!document.querySelector('.plugin-app:not([hidden])')"), 'plugin'); await clear('plugin')
  await click('.wb-head button[title=收起侧边栏]'); await clear('plugin-collapsed'); await click('.wb-reopen button')
  await click('.plugin-app header button[aria-label=关闭]')
  if (real) { win.maximize(); await until(() => run('innerWidth>1400'), 'maximized'); await clear('maximized'); win.unmaximize() }
  for (const width of [1000, 860, 700, 640]) { win.setContentSize(width, 700); await until(() => run(`innerWidth===${width}`), 'narrow'); await clear('width-' + width) }
  await run("document.querySelector('.wb-return-chat')?.click()"); await clear('conversation-640')
  console.log('PASS ' + pages.join(', '))
}
const fail = async (error) => { console.error('FAIL at: ' + step, error); app.exit(1) }
setTimeout(() => void fail(Error('Test timed out')), 120_000)
// Windows still holds some of the files then.
app.on('quit', () => { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* The system clears it. */ } })
app.on('window-all-closed', () => {})
app.once('browser-window-created', (_event, win) => {
  if (real) win.setPosition(0, 0); else win.hide()
  win.setSize(1360, 860); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.quit(), fail))
})
// Otherwise Electron shows a window with the error and waits.
try { require('../out/main/index.js') } catch (error) { console.error(error); process.exit(1) }
