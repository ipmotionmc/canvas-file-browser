// npm run build && node_modules/.bin/electron scripts/test-menus.cjs
// Every menu and confirmation of the app is its own. A native one would block the window, so here it fails the test.
const electron = require('electron'), { app, clipboard, nativeTheme, shell } = electron
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-menus-')))
const profile = join(tmp, 'profile'), root = join(tmp, '灯塔')
for (const dir of [profile, root, join(root, '素材')]) mkdirSync(dir)
writeFileSync(join(root, '剧本.md'), '# 灯塔'); 
const scenes = Array.from({ length: 7 }, (_, i) => '分场 ' + (i + 1) + ' 灯塔的清晨.md')
for (const name of scenes) writeFileSync(join(root, name), '# ' + name)
app.setPath('userData', profile); app.setPath('sessionData', profile)
app.commandLine.appendSwitch('lang', 'zh-CN'); app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
process.env.PATH = tmp + delimiter + process.env.PATH
for (const cli of ['codex', 'claude']) writeFileSync(join(tmp, cli), '#!/bin/sh\n[ "$1" = --version ] && echo "99.0.0" && exit 0\nexit 1\n', { mode: 0o700 })
let native = ''
electron.Menu.prototype.popup = function () { native = this.items.map(i => i.label).join(' ') }
const opened = []
// The clipboard belongs to whoever sits at this computer.
let copied = ''
clipboard.writeText = text => { copied = text }
shell.openPath = async path => { opened.push(path); return '' }
nativeTheme.themeSource = 'light'
let step = ''
async function test(win) {
  const web = win.webContents, run = code => web.executeJavaScript(code)
  const until = async (code, note = code) => { step = note; for (let n = 0; n < 160; n++) { if (await run('!!(' + code + ')')) return; await wait(40) } throw Error('Timeout: ' + note) }
  const shot = async name => { if (process.env.BOHU_TEST_SHOT) { await wait(350); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'menu-' + name + '.png'), (await web.capturePage()).toPNG()) } }
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const right = selector => run(`(e=>{const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+60,clientY:r.top+12}))})(document.querySelector(${JSON.stringify(selector)}))`)
  const key = name => run(`(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(name)},code:${JSON.stringify(name)},bubbles:true,cancelable:true}));0`)
  const menu = async (open, name) => {
    await open(); await until("document.querySelector('.canvas-menu')", name)
    // The whole menu is in the window, and no text of its own is wider than it.
    assert.ok(await run("(r=>r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight)(document.querySelector('.canvas-menu').getBoundingClientRect())"), name + ' fits')
    await shot(name)
    return run("[...document.querySelectorAll('.canvas-menu')].at(-1).innerText.split('\\n').map(s=>s.trim()).filter(Boolean)")
  }
  const pick = async id => { await click(`.canvas-menu [data-command="${id}"]`); await until("!document.querySelector('.canvas-menu')", 'closes after ' + id) }
  const leave = async () => { await key('Escape'); await until("!document.querySelector('.canvas-menu')", 'closed') }
  await run("window.addEventListener('blur',e=>e.stopImmediatePropagation(),true)")
  await until("document.querySelector('.project-line') && document.querySelector('.view-choice')", 'workbench')

  // The project's row.
  assert.deepEqual(await menu(() => right('.project-line'), 'project'), [process.platform === 'darwin' ? '在 Finder 中打开' : '在资源管理器中打开', '复制路径'])
  assert.ok(await run("document.querySelector('.project-line').hasAttribute('data-menu')"), 'the row stays marked')
  await pick('copy-path')
  for (let n = 0; n < 40 && !copied; n++) await wait(30)
  assert.equal(copied, root); assert.ok(!await run("document.querySelector('.project-line').hasAttribute('data-menu')"))
  await menu(() => right('.project-line'), 'project-again'); await key('ArrowDown'); await key('Enter')
  for (let n = 0; n < 40 && !opened.length; n++) await wait(30)
  assert.deepEqual(opened, [root], 'chosen with the keys')

  // A conversation's row.
  await run(`window.desktop.agent.create('claude',${JSON.stringify(root)})`); await until("document.querySelector('.wb-session')", 'conversation')
  assert.deepEqual(await menu(() => right('.wb-session'), 'session'), ['重命名', '打开工作目录', '显示会话文件'])
  await pick('rename'); await until("document.activeElement?.closest('.thread-rename,[data-editing]')", 'renaming, with the caret in it'); await key('Escape')
  await until("!document.querySelector('[data-editing]')", 'renaming left')

  // The buttons of the canvas.
  assert.deepEqual((await menu(() => click('.add-node'), 'add')).slice(0, 5), ['添加到 · 灯塔', '图片', '视频', '音频', '文件夹'])
  await leave()
  await menu(() => click('.view-choice'), 'view')
  assert.equal(await run("document.querySelector('.canvas-menu .menu-check').closest('button').dataset.command"), 'canvas'); await pick('list')
  await until("document.querySelector('.directory')", 'the list'); assert.equal(await run("document.querySelectorAll('.directory-entry').length"), 9)
  assert.equal((await menu(() => click('.location-ancestors'), 'path'))[0], root); await leave()
  await menu(() => click('[aria-label="工作区菜单"],[title="工作区菜单"]'), 'workspace'); await leave()
  await run("document.querySelector('.directory-entry[title=\"剧本.md\"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))"); await until("document.querySelector('.wb-tab')", 'a tab')
  await menu(() => right('.wb-tab'), 'tab'); await leave()
  // The list of tabs is there once they no longer fit.
  for (const name of scenes) {
    await click('.view-choice'); await until("document.querySelector('.canvas-menu')", 'view'); await pick('list')
    await until(`document.querySelector('.directory-entry[title="${name}"]')`, name); await run(`document.querySelector('.directory-entry[title="${name}"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`)
    await until(`[...document.querySelectorAll('.wb-tab [role=tab]')].some(t=>t.getAttribute('aria-label')==='${name}')`, 'tab ' + name)
  }
  await menu(() => click('.tab-picker'), 'tabs'); await pick('tab:0')
  await until("document.querySelector('.wb-tab [role=tab][aria-selected=true]')?.getAttribute('aria-label')==='剧本.md'", 'the first tab')
  // Above its button, where the composer is.
  await menu(() => click('.agent-tools [aria-haspopup=menu]:not(.agent-run)'), 'attach')
  assert.ok(await run("document.querySelector('.canvas-menu').getBoundingClientRect().bottom<=document.querySelector('.agent-tools [aria-haspopup=menu]:not(.agent-run)').getBoundingClientRect().top"), 'above the button')
  await click('.canvas-menu [data-command=recording]'); await until("document.querySelectorAll('.canvas-menu').length===2", 'inside'); await shot('attach-inside')
  await key('Escape'); await leave()

  nativeTheme.themeSource = 'dark'; await until("document.documentElement.dataset.theme==='dark'", 'dark')
  await menu(() => right('.project-line'), 'project-dark'); await leave()
  await menu(() => click('.add-node'), 'add-dark'); await leave()

  // Removing a theme asks first, in a dialog of the app.
  const themes = "JSON.parse(localStorage.getItem('workbench.preferences.v1')).customSkins.length"
  await run(`(()=>{const k='workbench.preferences.v1',s=JSON.parse(localStorage.getItem(k)||'{}'),skin={id:'local-pine',name:'松林',dark:true,accent:'#99bb99',panel:'#232b26',sidebar:'#1b211d',canvas:'#171c19'};localStorage.setItem(k,JSON.stringify({...s,customSkins:[skin],darkSkin:skin.id}));window.dispatchEvent(new StorageEvent('storage',{key:k}))})()`)
  await until("document.documentElement.dataset.skin==='local-pine'", 'the theme')
  await click('.open-settings'); await until("document.querySelector('.skin-remove')", 'settings')
  await click('.skin-remove'); await until("document.querySelector('.confirm-dialog[open]')", 'the question'); await shot('confirm')
  assert.equal(await run("document.activeElement.textContent"), '取消', 'a stray Enter removes nothing')
  await run("document.activeElement.click()"); await until("!document.querySelector('.confirm-dialog')", 'no'); assert.equal(await run(themes), 1)
  await click('.skin-remove'); await until("document.querySelector('.confirm-dialog[open]')", 'the question again'); await click('.confirm-go')
  await until("!document.querySelector('.confirm-dialog')", 'yes'); await until(themes + '===0', 'removed'); assert.ok(await run("!!document.querySelector('.pref-shell')"), 'the settings stay open')
  assert.equal(native, '', 'no native menu')
  assert.equal(await run("typeof window.desktop.popupMenu"), 'undefined')
  console.log('PASS project, conversation, add, view, path, workspace, tabs and composer menus, keys, light and dark, a question before removing')
}
const fail = async (error) => { console.error('FAIL at', step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 90000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setBounds({ x: 0, y: 0, width: 1280, height: 820 }); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
