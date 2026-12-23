// npm run build && node_modules/.bin/electron scripts/test-agent-picker.cjs
// The menu that picks the agent, with stand-ins for both CLIs.
const { app, nativeTheme } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-picker-')))
const profile = join(tmp, 'profile'), root = join(tmp, '灯塔')
for (const dir of [profile, root]) mkdirSync(dir)
app.setPath('userData', profile); app.setPath('sessionData', profile)
app.commandLine.appendSwitch('lang', 'zh-CN')
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
process.env.PATH = tmp + delimiter + process.env.PATH
writeFileSync(join(tmp, 'codex'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 99.1.0-alpha.5'); process.exit(0) }
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line)
  if (id === undefined) return
  const result = method === 'account/read' ? { account: { type: 'chatgpt', email: 'lighthouse@example.test', planType: 'pro' } } : method === 'model/list' ? { data: [], nextCursor: null } : {}
  setTimeout(() => console.log(JSON.stringify({ id, result })), method === 'account/read' ? 900 : 0)
})
`, { mode: 0o700 })
writeFileSync(join(tmp, 'claude'), '#!/bin/sh\n[ "$1" = --version ] && echo "99.2.0 (Claude Code)" && exit 0\nexit 1\n', { mode: 0o700 })
let step = ''
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const text = (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g,' ').trim() ?? ''`)
  const until = async (work, note) => { step = note; for (let n = 0; n < 200; n++) { if (await work()) return; await wait(50) } throw Error('Timeout: ' + note) }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(400); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'picker-' + name + '.png'), (await web.capturePage()).toPNG()) } }
  const press = (keyCode) => { web.sendInputEvent({ type: 'keyDown', keyCode }); if (keyCode === 'Enter') web.sendInputEvent({ type: 'char', keyCode }); web.sendInputEvent({ type: 'keyUp', keyCode }) }
  const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const focused = () => run('document.activeElement.innerText.replace(/\\s+/g," ").trim()')
  nativeTheme.themeSource = 'light'
  await run("window.addEventListener('blur',e=>e.stopImmediatePropagation(),true)")
  await until(async () => await text('.agent-choice') === 'Codex', 'ready')

  await click('.agent-choice')
  await until(async () => /^Codex 99\.1\.0-alpha\.5 Claude Code 99\.2\.0 检测版本与登录账号$/.test(await text('.agent-menu')), 'both agents')
  const box = await run("(r=>[r.left,r.top,r.right,r.bottom,innerWidth,innerHeight])(document.querySelector('.agent-menu').getBoundingClientRect())")
  assert.ok(box[0] >= 0 && box[1] >= 0 && box[2] <= box[4] && box[3] <= box[5], 'inside the window')
  await shot('open')

  // Checking keeps the menu open and puts the account under its agent.
  await click('.agent-detect')
  await until(async () => /检测中/.test(await text('.agent-detect')), 'checking')
  await until(async () => /alpha\.5 ChatGPT · li•••@example\.test · pro Claude/.test(await text('.agent-menu')), 'account')
  await shot('account')
  nativeTheme.themeSource = 'dark'
  await until(() => run("document.documentElement.dataset.theme==='dark'"), 'dark')
  await shot('dark')

  // The keys move, choose and leave.
  await run("document.querySelector('.agent-menu [aria-checked=true]').focus()")
  press('Down')
  await until(async () => /^Claude Code/.test(await focused()), 'next')
  press('Enter')
  await until(async () => await text('.agent-choice') === 'Claude Code' && !await text('.agent-menu'), 'chosen')
  await click('.agent-choice')
  await until(async () => /^Claude Code/.test(await focused()), 'opens on the chosen one')
  press('Escape')
  await until(async () => !await text('.agent-menu') && await focused() === 'Claude Code', 'closed, back on the button')

  // A conversation keeps its agent.
  await run("window.desktop.agent.create('claude'," + JSON.stringify(root) + ")")
  await until(() => run("!!document.querySelector('.wb-session')"), 'conversation')
  await click('.wb-session')
  await click('.agent-choice')
  await until(async () => /新建会话可切换 Agent/.test(await text('.agent-menu')), 'locked')
  assert.ok(await run("document.querySelector('.agent-menu [role=menuitemradio]').disabled"))
  await shot('locked')
  await run("document.querySelector('.agent-messages').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))")
  await until(async () => !await text('.agent-menu'), 'closed from outside')
  console.log('Agent picker test passed')
}
const fail = (error) => { console.error('FAIL at', step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 60000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), async (error) => { console.error(await win.webContents.executeJavaScript("document.querySelector('.agent-menu')?.innerText + ' | ' + document.activeElement.outerHTML.slice(0,200)").catch(() => '')); fail(error) }))
})
require('../out/main/index.js')
