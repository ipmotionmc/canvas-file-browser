// Run after npm run build. Uses isolated app data and no agent or network calls.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'canvas-history-ipc-')))
const profile = join(dir, 'profile')
const root = join(dir, 'project')
mkdirSync(profile)
mkdirSync(root)
app.setPath('userData', profile)
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
mkdirSync(join(root, 'scripts'))
writeFileSync(join(root, 'scripts', 'pre-existing.cjs'), 'const frames = 480')
writeFileSync(join(root, 'scripts', 'other.ts'), 'export const fps = 24')

async function test(win) {
  const run = (code) => win.webContents.executeJavaScript(code)
  const path = JSON.stringify(root)
  assert.equal((await run('window.desktop.recording.status()')).active, false)
  assert.equal(await run('window.desktop.history.active()'), false)
  const created = await run(`window.desktop.createFile(${path},'csv')`)
  assert.ok(created.ok)
  assert.equal(await run('window.desktop.history.active()'), true)
  const child = once(app, 'browser-window-created')
  await run('window.desktop.history.open()')
  const [, viewer] = await child
  const read = (code) => viewer.webContents.executeJavaScript(code)
  assert.equal(await read('typeof window.desktop'), 'undefined')
  const list = await read('window.projectHistory.list()')
  assert.equal(list.items.length, 1)
  const id = JSON.stringify(list.items[0].id)
  const bundle = await read(`window.projectHistory.read(${id})`)
  assert.match(JSON.stringify(bundle.initial), /pre-existing/)
  assert.ok(bundle.operations.some((o) => o.type === 'fs.committed'))
  await read("document.querySelector('.history-row').click()")
  async function until(expression) {
    for (let i = 0; i < 120; i++) {
      if (await read(expression)) return
      await wait(50)
    }
    throw Error('Timed out ' + expression)
  }
  await until("document.querySelector('.canvas-count')?.textContent==='3 个文件'")
  await read(
    `(()=>{const i=document.querySelector('.timeline-line input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,0);i.dispatchEvent(new Event('input',{bubbles:true}))})()`
  )
  await until("document.querySelector('.canvas-count')?.textContent==='2 个文件'")
  await read("document.querySelector('.open-code').click()")
  await until("document.querySelectorAll('.source-nav nav button').length===2")
  await read("document.querySelector('.source-nav [title$=cjs]').click()")
  await until("document.querySelector('.cm-content')?.innerText.includes('480')")
  await read("document.querySelector('.source-nav [title$=ts]').click()")
  await until("document.querySelector('.cm-content')?.innerText.includes('fps')")
  await read("document.querySelector('[aria-label=关闭文件预览]').click()")
  await until("document.querySelector('.canvas-count')")
  assert.equal(await read("document.querySelector('.canvas-count')?.textContent"), '2 个文件')
  assert.equal((await read('window.projectHistory.configure(false)')).enabled, false)
  assert.equal(await run('window.desktop.history.active()'), false)
  // Explicit capture remains independent of the automatic preference.
  assert.equal((await run(`window.desktop.recording.start(${path})`)).active, true)
  const saved = await run('window.desktop.recording.stop()')
  assert.match(readFileSync(saved.path, 'utf8'), /pre-existing/)
  assert.equal((await read('window.projectHistory.list()')).items.length, 1)
  console.log('Automatic project history, isolated viewer and manual capture passed')
}

function fail(error) {
  console.error(error)
  app.exit(1)
}
setTimeout(() => fail(new Error('Project history test timed out')), 30000)
app.on('quit', () => rmSync(dir, { recursive: true, force: true }))
app.once('browser-window-created', (_, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.quit(), fail))
})
require('../out/main/index.js')
