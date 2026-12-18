// npm run saas:build && npm exec -- electron scripts/test-panes.cjs
// Browser build, no desktop bridge, in an isolated Chromium session.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { once } = require('node:events')
const { setTimeout: wait } = require('node:timers/promises')
const { buildSync } = require('esbuild')

const dir = mkdtempSync(join(tmpdir(), 'canvas-panes-'))
app.setPath('userData', join(dir,'profile'))
app.dock?.hide()
async function run() {
  const outfile = join(dir, 'server.cjs')
  buildSync({
    stdin:{contents:`
      export { workspaceService } from './services/workspace/server'
      export { Storage, openStore } from './services/workspace/storage'
      export { CLOUD_ROOT } from './src/core/cloud'
    `, resolveDir:process.cwd()}, bundle:true, platform:'node', tsconfig:'tsconfig.node.json', outfile,
  })
  const { workspaceService, Storage, openStore, CLOUD_ROOT } = require(outfile)
  const file = join(dir,'test.sqlite')
  const db = openStore(file)
  const storage = new Storage(db,'preview')
  for (let i = 0; i < 16; i++) {
    const name = 'project-' + i
    storage.mkdir(CLOUD_ROOT,name)
    storage.saveMessage(null,'session-' + i,CLOUD_ROOT + '/' + name)
  }
  storage.upload(CLOUD_ROOT,'notes.md',Buffer.from('Frosted meadow'))
  db.close()
  const server = workspaceService({file,local:true,accounts:{},publicDir:resolve('dist/workspace/public')})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const win = new BrowserWindow({ show:false, width:1200, height:760, useContentSize:true,
    webPreferences:{backgroundThrottling:false, partition:'test-panes'} })
  const web = win.webContents
  const evaluate = script => web.executeJavaScript(script)
  const url = 'http://127.0.0.1:' + server.address().port
  const width = selector => evaluate(`document.querySelector('${selector}').getBoundingClientRect().width`)
  const until = async expression => {
    for (let i=0; i<100; i++) {
      if (await evaluate(expression)) return
      await wait(40)
    }
    throw Error('Timed out: ' + expression)
  }
  const drag = async (pane, dx) => {
    const x = await evaluate(`Math.round(document.querySelector('[data-pane=${pane}]').getBoundingClientRect().left+8)`)
    assert.equal(await evaluate(`document.elementFromPoint(${x},350).dataset.pane`),pane)
    const mouse = (type, offset) => web.sendInputEvent({type,button:'left',modifiers:type==='mouseUp' ? [] : ['leftButtonDown'],clickCount:1,x:x+offset,y:350})
    mouse('mouseDown',0)
    await wait(40)
    mouse('mouseMove',dx)
    await wait(65)
    assert.equal(await evaluate("document.querySelector('.wb').dataset.resizing"),pane)
    mouse('mouseUp',dx)
    await wait(65)
    assert.equal(await evaluate("document.querySelector('.wb').dataset.resizing"),undefined)
  }
  try {
    const ready = "document.querySelectorAll('.wb-session').length === 16"
    await win.loadURL(url)
    await until(ready)
    await evaluate("document.querySelector('.open-settings').click()")
    await until("!!document.querySelector('[data-skin-id=midnight]')")
    await evaluate("document.querySelector('[data-skin-id=midnight]').click()")
    await evaluate("document.querySelector('[data-field=canvasColor] .skin-swatches button').click()")
    await evaluate("document.querySelector('.preferences header button').click()")
    await evaluate("document.querySelector('.project-search-open').click()")
    await until("document.activeElement.matches('.ps-input input')")
    await web.insertText('Frosted meadow')
    await until("document.querySelector('#ps-results b')?.textContent==='notes.md'")
    await evaluate("document.querySelector('.ps-next').click()")
    await until("document.querySelector('.project-find')?.dataset.expanded==='false'")
    await evaluate("document.querySelector('.ps-input button:last-child').click()")
    const rail = await width('.wb-sidebar')
    await drag('rail',90)
    assert.equal(await width('.wb-sidebar'),rail+90)
    await drag('chat',100)
    assert.equal(await width('.wb-conversation'),525)
    await win.loadURL(url)
    await until(ready)
    assert.equal(await evaluate('document.documentElement.dataset.skin'),'midnight')
    assert.equal(await evaluate("document.documentElement.style.getPropertyValue('--board-background')"),'#ffffff')
    assert.equal(await width('.wb-sidebar'),rail+90)
    assert.equal(await width('.wb-conversation'),525)
    const snapshot = `[...document.querySelectorAll('.thread-project')].map(el => el.ariaLabel)`
    const paths = await evaluate(snapshot)
    await evaluate("document.querySelector('.wb-sessions').scrollTop=390")
    const y = "document.querySelectorAll('.wb-session')[10].getBoundingClientRect().y"
    const before = await evaluate(y)
    await evaluate("document.querySelectorAll('.wb-session')[10].click()")
    await until("document.querySelectorAll('.wb-session')[10].getAttribute('aria-pressed')==='true'")
    assert.deepEqual(await evaluate(snapshot),paths)
    assert.equal(await evaluate(y),before)
    await win.loadURL(url)
    await until(ready)
    await until("document.querySelectorAll('.wb-session')[10].getAttribute('aria-pressed')==='true'")
    assert.deepEqual(await evaluate(snapshot),paths)
    win.setContentSize(940,760)
    await until('innerWidth===940')
    await wait(100)
    assert.equal(await width('.wb-space'),290)
    win.setContentSize(800,760)
    await until("!!document.querySelector('.wb-reopen')")
    await evaluate("document.querySelector('.wb-reopen button').click()")
    await until("!!document.querySelector('[data-pane=rail]')")
    assert.equal(await width('.wb-sidebar'),218)
    await drag('rail',36)
    assert.equal(await width('.wb-sidebar'),254)
    win.setContentSize(1200,760)
    await until("!!document.querySelector('[data-pane=chat]')")
    await wait(80)
    assert.equal(await width('.wb-sidebar'),rail+90)
    assert.equal(await width('.wb-conversation'),525)
    assert.deepEqual(await evaluate(snapshot), paths)
    console.log('PASS web build: both dividers, reload, project order and scroll, canvas reserve, drawer')
  } finally {
    win.destroy()
    server.close()
    server.closeAllConnections()
  }
}
app.on('window-all-closed', () => {})
app.whenReady().then(run).then(() => app.exit(0), error => {console.error(error);app.exit(1)})
app.on('quit', () => rmSync(dir,{recursive:true,force:true}))
