// npm run build && node_modules/.bin/electron scripts/test-mention-folders.cjs
// The @ list with real keys and clicks: folders open level by level, also in a project too large to be read at once.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-mention-'))), profile = join(tmp, 'profile'), root = join(tmp, '项目')
mkdirSync(profile)
for (const dir of ['01 视频样本/夜 景/近景', '空文件夹']) mkdirSync(join(root, dir), { recursive: true })
for (const file of ['01 视频样本/夜 景/近景/手.txt', '01 视频样本/夜 景/湖.txt', '01 视频样本/说明.md', '01 视频样本/镜头 10.txt', '01 视频样本/镜头 2.txt']) writeFileSync(join(root, file), 'x')
// The list stops reading after 300 folders, before it gets to what is inside the last ones.
for (let n = 0; n < 320; n++) mkdirSync(join(root, '素材库', String(n).padStart(3, '0'), '深处'), { recursive: true })
writeFileSync(join(root, '素材库/319/深处/底.txt'), 'x')
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))

let step = ''
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (code, note = code) => { step = note; for (let n = 0; n < 200; n++) { if (await run('!!(' + code + ')')) return; await wait(40) } throw Error('Timeout: ' + note + '\n' + JSON.stringify(await seen())) }
  const list = "[...document.querySelectorAll('.composer-picker [role=option]')]"
  const seen = () => run(`({ text: document.querySelector('#agent-prompt')?.value, list: ${list}.map(o => o.querySelector('strong').textContent), at: document.querySelector('.picker-heading button')?.textContent })`)
  const names = (...wanted) => until(`JSON.stringify(${list}.map(o => o.querySelector('strong').textContent)) === ${JSON.stringify(JSON.stringify(wanted))}`, 'lists ' + wanted)
  const at = (path) => until(`(document.querySelector('.picker-heading button')?.textContent ?? '') === ${JSON.stringify(path)}`, 'in ' + (path || 'the project'))
  web.debugger.attach('1.3')
  const send = (method, params) => web.debugger.sendCommand(method, params)
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const type = async (text) => { await send('Input.insertText', { text }); await wait(80) }
  const codes = { Enter: 13, ArrowDown: 40, Backspace: 8, Escape: 27 }
  const key = async (name) => {
    const event = { key: name, code: name, windowsVirtualKeyCode: codes[name] }
    await send('Input.dispatchKeyEvent', { type: name === 'Enter' ? 'keyDown' : 'rawKeyDown', ...event, ...(name === 'Enter' && { text: '\r' }) })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
    await wait(80)
  }
  const click = async (code) => {
    const [x, y] = await run(`(b => [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)])((${code}).getBoundingClientRect())`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    await wait(80)
  }
  const row = (name) => `${list}.find(o => o.querySelector('strong').textContent === ${JSON.stringify(name)})`
  const text = () => run("document.querySelector('#agent-prompt').value"), caret = () => run("document.querySelector('#agent-prompt').selectionStart")
  const clear = async () => { await run("(e => { e.focus(); e.select() })(document.querySelector('#agent-prompt'))"); await key('Backspace') }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { web.invalidate(); await web.capturePage(); await wait(500); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'mention-' + name + '.png'), (await web.capturePage()).toPNG()) } }

  await until("document.querySelector('#agent-prompt') && !document.querySelector('#agent-prompt').disabled")
  await run("document.querySelector('#agent-prompt').focus()")

  // By keyboard, in the middle of a sentence, through folders with spaces in their names.
  await type('把放进片头')
  await run("document.querySelector('#agent-prompt').setSelectionRange(1, 1)")
  await type('@视频')
  await until(row('01 视频样本'))
  await key('Enter')
  await at('01 视频样本')
  await names('01 视频样本', '夜 景', '镜头 2.txt', '镜头 10.txt', '说明.md')
  assert.deepEqual([await text(), await caret()], ['把@放进片头', 2])
  await shot('folder')
  await key('ArrowDown')
  await key('Enter')
  await at('01 视频样本/夜 景')
  await names('夜 景', '近景', '湖.txt')
  // Typing searches below the open folder, and Backspace goes back up once nothing is typed.
  await type('手')
  await names('手.txt')
  await key('Backspace')
  await names('夜 景', '近景', '湖.txt')
  await key('Backspace')
  await at('01 视频样本')
  await key('ArrowDown')
  await key('Enter')
  await key('ArrowDown')
  await key('ArrowDown')
  await key('Enter')
  await until("!document.querySelector('.composer-picker')")
  assert.equal(await text(), '把 @「湖.txt」 放进片头')

  // With the mouse: in, up again, and the folder itself.
  await clear()
  await type('@')
  await until(row('01 视频样本'))
  await click(row('01 视频样本'))
  await at('01 视频样本')
  await click("document.querySelector('.picker-heading button')")
  await at('')
  await click(row('01 视频样本'))
  await at('01 视频样本')
  await click(row('01 视频样本'))
  await until("!document.querySelector('.composer-picker')")
  assert.equal(await text(), '@「01 视频样本」 ')

  // A new @ starts at the top. An empty folder still can be mentioned.
  await type('@')
  await until(row('空文件夹'))
  await at('')
  await click(row('空文件夹'))
  await names('空文件夹')
  await key('Escape')
  await until("!document.querySelector('.composer-picker')")

  // Beyond what was read at first.
  await clear()
  await type('@319')
  await until(row('319'))
  await key('Enter')
  await names('319', '深处')
  await key('ArrowDown')
  await key('Enter')
  await names('深处', '底.txt')
  await key('ArrowDown')
  await key('Enter')
  await until("!document.querySelector('.composer-picker')")
  assert.equal(await text(), '@「底.txt」 ')
  console.log('PASS keyboard, mouse, spaces, search inside, back up, the folder itself, large project')
}
const fail = (error) => { console.error('FAIL at: ' + step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 90_000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.setBounds({ x: 0, y: 0, width: 1440, height: 900 })
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require(process.env.BOHU_PAYLOAD || '../out/main/index.js')
