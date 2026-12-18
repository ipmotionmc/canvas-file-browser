// Run after npm run build. Use isolated app data and real project directories.
const { app, Menu } = require('electron')
const { name, productName } = require('../package.json')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'canvas-session-order-')))
// Simulate the default paths of a renamed bundle with an existing profile.
const profile = join(dir, name)
const branded = join(dir, productName)
mkdirSync(profile)
mkdirSync(branded)
app.setPath('appData', dir)
app.setPath('userData', branded)
app.setPath('sessionData', branded)
app.dock?.hide()
const sessions = Array.from({length:16}, (_,i) => {
  const root = join(dir,'project-' + i)
  mkdirSync(root)
  return {id:randomUUID(), title:'session-' + i, provider:'codex', projectRoot:root, cwd:root,
    createdAt:1000+i, updatedAt:1000+i, status:'idle', activity:'', messages:[], requests:[], changes:[]}
})
writeFileSync(join(profile,'agent-sessions.json'), JSON.stringify({version:1, sessions}))
writeFileSync(join(profile,'config.json'),JSON.stringify({root:sessions[15].cwd}))

async function test(win) {
  assert.equal(app.name, productName)
  assert.equal(app.getPath('userData'), profile)
  assert.equal(app.getPath('sessionData'), profile)
  if (process.platform === 'darwin') assert.equal(Menu.getApplicationMenu().items[0].label, productName)
  const web = win.webContents
  const evaluate = code => web.executeJavaScript(code)
  const until = async expression => {
    for (let i=0; i<150; i++) {
      if (await evaluate(expression)) return
      await wait(40)
    }
    throw Error('Timed out: ' + expression)
  }
  const ready = "document.querySelectorAll('.wb-session').length===16 && !!document.querySelector('.project-open[aria-current]')"
  await until(ready)
  assert.ok([productName, 'Bohu'].includes(await evaluate('document.title')))
  console.log('PASS renamed client uses existing profile, project data and menu')
  const snapshot = "[...document.querySelectorAll('.thread-project')].map(el => el.ariaLabel)"
  const paths = await evaluate(snapshot)
  await evaluate("document.querySelector('.wb-sessions').scrollTop=340")
  for (const i of [10,8,11]) {
    const row = `document.querySelectorAll('.wb-session')[${i}]`
    const before = await evaluate(row+'.getBoundingClientRect().y')
    const point = await evaluate(`(() => {const r=${row}.getBoundingClientRect();return {x:Math.round(r.x+40),y:Math.round(r.y+10)}})()`)
    assert.ok(await evaluate(`document.elementFromPoint(${point.x},${point.y})?.closest('.wb-session')===${row}`))
    for (const type of ['mouseDown','mouseUp']) web.sendInputEvent({type, ...point, button:'left',clickCount:1})
    await until(`document.querySelector('.project-open[aria-current]')?.title===${JSON.stringify(paths[i])}`)
    await wait(100)
    assert.deepEqual(await evaluate(snapshot),paths)
    assert.equal(await evaluate(row+'.getBoundingClientRect().y'),before)
    assert.equal(await evaluate(row+".getAttribute('aria-pressed')"),'true')
  }
  console.log('PASS desktop project order and scroll after three switches')
  await win.loadFile(join(__dirname,'../out/renderer/index.html'))
  await until(ready)
  assert.deepEqual(await evaluate(snapshot),paths)
  console.log('PASS desktop project order after reload')
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Desktop smoke test timeout')), 30000)
app.on('quit', () => rmSync(dir,{recursive:true,force:true}))
app.once('browser-window-created', (_e, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
