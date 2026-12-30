// npm run saas:build && npm exec -- electron scripts/test-directory-tabs.cjs
// Browser build, no desktop bridge, in an isolated Chromium session.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { once } = require('node:events')
const { setTimeout: wait } = require('node:timers/promises')
const { buildSync } = require('esbuild')

const dir = mkdtempSync(join(tmpdir(), 'canvas-directory-'))
app.setPath('userData', join(dir, 'profile'))
app.dock?.hide()
async function run() {
  const outfile = join(dir, 'server.cjs')
  buildSync({
    stdin: {
      contents: `
      export { workspaceService } from './services/workspace/server'
      export { Storage, openStore } from './services/workspace/storage'
      export { CLOUD_ROOT } from './src/core/cloud'
    `,
      resolveDir: process.cwd(),
    },
    bundle: true,
    platform: 'node',
    tsconfig: 'tsconfig.node.json',
    outfile,
  })
  const { workspaceService, Storage, openStore, CLOUD_ROOT } = require(outfile)
  const file = join(dir, 'test.sqlite')
  const db = openStore(file)
  const storage = new Storage(db, 'preview')
  storage.mkdir(CLOUD_ROOT, '素材')
  const nested = CLOUD_ROOT + '/素材'
  storage.mkdir(nested, '镜头')
  storage.mkdir(nested + '/镜头', '原片')
  for (const name of ['A.md', 'B.md', 'C.md', 'D.csv'])
    storage.upload(nested + '/镜头', name, Buffer.from('title,description\none,two'))
  storage.mkdir(CLOUD_ROOT, '资料库')
  for (let i = 0; i < 320; i++)
    storage.upload(CLOUD_ROOT + '/资料库', 'doc-' + String(i).padStart(3, '0') + '.md', Buffer.from('doc'))
  db.close()
  const server = workspaceService({
    file,
    local: true,
    accounts: {},
    publicDir: resolve('dist/workspace/public'),
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 760,
    useContentSize: true,
    webPreferences: { backgroundThrottling: false, partition: 'test-directory-tabs' },
  })
  const web = win.webContents
  const evaluate = (script) => web.executeJavaScript(script)
  const url = 'http://127.0.0.1:' + server.address().port
  const shot = async (name) => {
    if (!process.env.CAPTURE_TESTS) return
    await wait(120)
    const bounds = await evaluate(`document.querySelector('.wb-space').getBoundingClientRect().toJSON()`)
    const image = await web.capturePage(
      Object.fromEntries(['x', 'y', 'width', 'height'].map((k) => [k, Math.round(bounds[k])]))
    )
    require('node:fs').writeFileSync(
      join(tmpdir(), 'dir-' + name + '.png'),
      image.resize({ width: 620 }).toPNG()
    )
  }
  const until = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression)) return
      await wait(40)
    }
    throw Error('Timed out: ' + expression)
  }
  const click = async (selector, type = 'click', button = 0) => {
    await until(`!!document.querySelector('${selector}')`)
    return evaluate(
      `document.querySelector('${selector}').dispatchEvent(new MouseEvent('${type}',{bubbles:true,cancelable:true,button:${button},clientX:800,clientY:90}))`
    )
  }
  const menu = async (label) => {
    const item = `Array.from(document.querySelectorAll('.canvas-menu button')).find(b=>b.textContent.trim()==='${label}')`
    await until('!!' + item)
    await evaluate(item + '.click()')
  }
  const mode = async (name) => {
    await click('.view-choice')
    await menu(name)
  }
  const item = (name) => '.directory button[title="' + name + '"]'
  const open = async (name) => {
    await click(item(name))
    await click(item(name), 'dblclick')
  }
  try {
    await win.loadURL(url)
    await evaluate(
      `(()=>{const key='workbench.preferences.v1'; localStorage.setItem(key,JSON.stringify({language:'en'}));window.dispatchEvent(new StorageEvent('storage',{key}))})()`
    )
    await until(`document.querySelector('#crumbs .current')?.title === '${CLOUD_ROOT}'`)
    await mode('Grid')
    const tab = (name) => '.wb-tab [aria-label="' + name + '"]'
    const active = async (name) => until(`document.querySelector('${tab(name)}')?.ariaSelected==='true'`)
    const hasItem = (name) => until(`!!document.querySelector('${item(name)}')`)
    const here = (name) => until(`document.querySelector('.directory-path strong')?.innerText==='${name}'`)
    const key = (selector, key, extra = {}) =>
      evaluate(
        `document.querySelector('${selector}').dispatchEvent(new KeyboardEvent('keydown', {key:'${key}',bubbles:true,cancelable:true,...${JSON.stringify(extra)}}))`
      )
    const file = async (name) => {
      await open(name)
      await active(name)
    }
    const onTab = async (name, label) => {
      await click(tab(name), 'contextmenu', 2)
      await menu(label)
    }
    await click(item('素材') + ' + .directory-enter')
    await open('镜头')
    await here('镜头')
    await hasItem('A.md')
    await shot('grid')
    await mode('List')
    await here('镜头')
    await key(item('原片'), 'Enter')
    await here('原片')
    await click('.directory-up')
    await hasItem('A.md')
    await until(`document.querySelector('${item('原片')}').ariaPressed==='true'`)
    await key('.directory', 'ArrowLeft', { altKey: true })
    await here('原片')
    await click('.history-nav button:nth-child(2)')
    await here('镜头')
    await shot('list')
    await click('.directory-sort')
    await click('.ui-select-list [data-value="size"]')
    await until("document.querySelector('.directory-sort').title==='Largest files first'")
    await mode('Grid')
    await here('镜头')
    await mode('List')
    await here('镜头')
    await click('.directory-path button')
    await hasItem('资料库')
    await open('资料库')
    await hasItem('doc-000.md')
    await key('.directory', 'End')
    await until(`document.querySelector('${item('doc-319.md')}')?.ariaPressed==='true'`)
    assert.ok(await evaluate("document.querySelectorAll('.directory-entry').length<60"))
    await file('doc-319.md')
    await click('#crumbs .current')
    await hasItem('doc-319.md')
    await mode('Grid')
    await hasItem('doc-319.md')
    await mode('List')
    await hasItem('doc-319.md')
    await click('.directory-up')
    await hasItem('资料库')
    await key('.directory', '[', { metaKey: true })
    await hasItem('doc-319.md')
    assert.ok(await evaluate("document.querySelector('.directory').scrollTop>10000"))
    await click('.directory-up')
    await open('素材')
    await open('镜头')
    await hasItem('A.md')
    await click(item('A.md'))
    await key(item('A.md'), 'F2')
    await until("!!document.querySelector('.directory-rename input')")
    await key('.directory-rename input', 'Escape')
    await until("!!document.querySelector('.directory.list')")
    console.log(
      'PASS grid, list, three levels, parent, breadcrumbs, keyboard, history, selection, virtual scroll, rename'
    )
    for (const name of ['A.md', 'B.md', 'C.md']) {
      await file(name)
      if (name !== 'C.md') await click('#crumbs .current')
    }
    await click(tab('B.md'))
    await active('B.md')
    await click(tab('B.md'), 'auxclick', 1)
    await active('C.md')
    await onTab('A.md', 'Close tabs to the left')
    await active('C.md')
    await click(tab('A.md'), 'contextmenu', 2)
    await shot('tabs')
    await menu('Close tabs to the right')
    await active('A.md')
    await click('#crumbs .current')
    await file('D.csv')
    await click('.csv-scroll tbody td.csv-cell', 'dblclick')
    await until("!!document.querySelector('.wb-tab[data-editing=true]')")
    await onTab('A.md', 'Close all file tabs')
    await active('D.csv')
    assert.equal(await evaluate("document.querySelectorAll('.wb-tab').length"), 1)
    await key('.csv-scroll textarea', 'Escape')
    await until("!document.querySelector('.wb-tab[data-editing=true]')")
    await onTab('D.csv', 'Close tab')
    await hasItem('D.csv')
    await mode('Canvas')
    await until("!document.querySelector('.directory-browser')")
    console.log('PASS tab menu, middle click, adjacent tab, protected CSV draft, return to folder and canvas')
  } catch (error) {
    console.log(
      await evaluate(
        `[document.querySelector('.wb-space')?.innerText.slice(0,350),document.querySelector('.canvas-menu')?.innerText]`
      )
    )
    throw error
  } finally {
    win.destroy()
    server.close()
    server.closeAllConnections()
  }
}
app.on('window-all-closed', () => {})
app
  .whenReady()
  .then(run)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error)
      app.exit(1)
    }
  )
app.on('quit', () => rmSync(dir, { recursive: true, force: true }))
