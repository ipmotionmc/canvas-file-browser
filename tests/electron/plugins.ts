import { app, BrowserWindow, protocol, webContents } from 'electron'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { statEntry, listDir, resolveInput } from '../../src/main/localSource'
import { missingLayout } from '../../src/core/directoryLayout'
import { examples } from '../../src/main/plugins/examples'
import { PluginHost } from '../../src/main/plugins/host'
import { pluginScheme } from '../../src/main/plugins/runtime'

protocol.registerSchemesAsPrivileged([{ scheme: pluginScheme, privileges: {
  standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true,
} }])

async function waitFor(condition: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await condition()) return
    await delay(50)
  }
  throw Error('Timed out waiting for plugin state')
}

async function smoke() {
  await app.whenReady()
  const root = await realpath(__dirname)
  const data = app.getPath('userData')
  const target = join(root, 'test.note')
  const folder = join(root, '.canvas', 'plugins', 'test')
  await mkdir(folder, { recursive: true })
  await writeFile(target, 'hello')
  const win = new BrowserWindow({ show: false, webPreferences: {
    preload: join(__dirname, '../preload/index.js'), sandbox: false, contextIsolation: true,
  } })
  let currentRoot = root
  const host = new PluginHost(data, () => currentRoot, examples)
  host.attach(win)
  const shell = win.webContents
  const guests = () => webContents.getAllWebContents().filter(page => page !== shell)
  await win.loadURL('data:text/html,<title>Shell</title>')
  const evaluate = (method: string, arg: object) => shell.executeJavaScript(
    'window.desktop.plugins.' + method + '(' + JSON.stringify(arg) + ')')
  for (const logic of [false, true]) {
    await writeFile(join(folder, 'plugin.json'), JSON.stringify({
      apiVersion: 1, id: 'test', name: 'Test', match: { extensions: ['.note'] },
      thumbnail: { label: 'Note', color: '#336699' }, logic,
    }))
    await writeFile(join(folder, 'view.html'), '<p>ready</p><script>window.postMessage("initializing", "*")</script>')
    await writeFile(join(folder, 'logic.js'), 'window.run = input => input.toUpperCase()')
    const key = randomUUID()
    const result = await evaluate('manage', { action: 'scan', root })
    const digest = result.items[0].digest
    await evaluate('manage', { action: 'enable', root, digest, enabled: true })
    await evaluate('action', { action: 'open', key, digest, path: target })
    await evaluate('action', { action: 'show', key, x: 0, y: 0, width: 320, height: 280 })
    await waitFor(() => guests().length === (logic ? 2 : 1) && guests().every(page => !!page.getURL() && !page.isLoading()))
    const view = win.contentView.children[0] as Electron.WebContentsView
    const page = view.webContents
    assert.equal(new Set([shell, ...guests()].map(c => c.getOSProcessId())).size, logic ? 3 : 2)
    for (const guest of guests()) {
      assert.equal(await guest.executeJavaScript('typeof require + typeof process + typeof window.desktop'), 'undefinedundefinedundefined')
    }
    assert.equal(await page.executeJavaScript('bohu.text()'), 'hello')
    assert.equal(await page.executeJavaScript("fetch('https://invalid.example').then(()=>false,()=>true)"), true)
    if (logic) {
      assert.equal(await page.executeJavaScript("bohu.run('hello')"), 'HELLO')
      assert.equal(await page.executeJavaScript("bohu.run('x'.repeat(2100000)).then(()=>false,()=>true)"), true)
      assert.equal(await page.executeJavaScript("bohu.run('retry')"), 'RETRY')
    }
    await evaluate('action', { action: 'hide', key })
    await waitFor(() => !view.getVisible())
    if (logic) host.reset()
    else await evaluate('action', { action: 'close', key })
    await waitFor(() => guests().length === 0)
  }
  await cp('demo/plugin-workspace', join(root, 'demo'), { recursive: true })
  for (const [id, name] of [['csv-reader', 'Clips.csv'], ['cut-editor', 'Coast.cut']]) {
    const result = await evaluate('manage', { action: 'scan', root })
    const digest = result.items.find((item: { id: string }) => item.id === id).digest
    const key = randomUUID()
    await evaluate('manage', { action: 'enable', root, digest, enabled: true })
    const card = await shell.executeJavaScript('window.desktop.plugins.preview(' + JSON.stringify(join(root,'demo',name)) + ',' + JSON.stringify(digest) + ')')
    if (id === 'cut-editor') assert.deepEqual(card.bars, [3, 3.25])
    else assert.match(card.lines[0], /[A-Za-z]/)
    await evaluate('action', { action: 'open', key, digest, path: join(root, 'demo', name) })
    await evaluate('action', { action: 'show', key, x: 0, y: 0, width: 700, height: 520 })
    await waitFor(() => win.contentView.children.length > 0)
    const page = (win.contentView.children[0] as Electron.WebContentsView).webContents
    await waitFor(() => !!page.getURL() && !page.isLoading())
    if (id === 'csv-reader') {
      await waitFor(() => page.executeJavaScript("document.querySelectorAll('tbody tr').length === 2"))
      assert.match(await page.executeJavaScript('document.body.innerText'), /Ridge, west/)
    } else {
      await waitFor(() => page.executeJavaScript("document.querySelector('video')?.readyState >= 2"))
      assert.match(await page.executeJavaScript('document.body.innerText'), /6.25s/)
      await page.executeJavaScript("document.querySelector('#right').click()")
      await waitFor(() => page.executeJavaScript("document.querySelector('#timeline button').innerText.includes('Offshore')"))
      await page.executeJavaScript("document.querySelector('#remove').click()")
      await waitFor(() => page.executeJavaScript("document.querySelectorAll('#timeline button').length === 1"))
    }
    await evaluate('manage', { action: 'enable', root, digest, enabled: false })
    await waitFor(() => guests().length === 0)
  }
  // Exercise the built workbench and its real preload without starting an agent.
  host.reset()
  currentRoot = join(root, 'demo')
  win.setSize(1280, 840)
  shell.ipc.handle('fs:root', () => statEntry(currentRoot, false))
  shell.ipc.handle('fs:list', async (_event, path) =>
    host.files(currentRoot, await listDir(path, await host.folders(currentRoot))))
  shell.ipc.handle('fs:resolve', async (_event, path) =>
    resolveInput(path, currentRoot, await host.folders(currentRoot)))
  shell.ipc.handle('menu:popup', (_event, items: Array<{ id?: string }>) =>
    items.some(item => item.id === 'plugins') ? 'plugins' : 'grid')
  shell.ipc.handle('fs:watch', () => {})
  shell.ipc.handle('fs:thumb', () => null)
  shell.ipc.handle('fs:currentTask', () => null)
  shell.ipc.handle('history:active', () => false)
  shell.ipc.handle('recording:status', () => ({ active: false, operations: 0, warnings: [] }))
  shell.ipc.handle('agent:snapshot', () => ({ sessions: [], installations: [] }))
  shell.ipc.handle('seeds:jobs', () => [])
  shell.ipc.handle('layout:read', missingLayout)
  shell.ipc.handle('csv:read', () => ({ text: 'header', schema: { version: 1, columns: [] } }))
  const run = (code: string) => shell.executeJavaScript(code)
  const until = (code: string) => waitFor(() => run('Boolean(' + code + ')')).catch(async error => {
    console.error(code, await run("document.body.innerText.slice(-1200)"))
    throw error
  })
  shell.on('console-message', event => { if (event.level === 'error') console.error(event.sourceId, event.lineNumber, event.message) })
  await win.loadFile(join(process.cwd(), 'out/renderer/index.html'))
  await until("document.querySelector('.project-search-open + button')")
  await run("document.querySelector('.view-choice').click()")
  await until("document.querySelector('.directory-entry')")
  await run("document.querySelector('.project-search-open + button').click()")
  await until("document.querySelector('.plugin-center article:last-child button:not(:disabled)')")
  await run("document.querySelector('.plugin-center article:last-child button').click()")
  await until("document.querySelector('.plugin-center article:last-child button[aria-pressed=true]:not(:disabled)')")
  await run("document.querySelector('.plugin-center footer button').click()")
  await until("document.querySelector('.agent-dock .agent-skill')")
  await until("document.querySelector('.directory-entry[title=\"Coast.cut\"] .plugin-thumbnail')")
  await run("document.querySelector('.directory-entry[title=\"Coast.cut\"]').dispatchEvent(new MouseEvent('dblclick', { bubbles:true }))")
  await until("document.querySelector('.plugin-tab')")
  await waitFor(() => guests().length === 2 && guests().every(page => !!page.getURL() && !page.isLoading()))
  const editor = (win.contentView.children[0] as Electron.WebContentsView)
  await waitFor(() => editor.getVisible() && editor.webContents.executeJavaScript("document.querySelector('video')?.readyState >= 2"))
  const edit = (script: string) => editor.webContents.executeJavaScript(script)
  await edit("document.querySelector('#duplicate').click();document.querySelector('#duplicate').click()")
  await waitFor(() => edit("document.querySelectorAll('#timeline button').length === 4 && !document.querySelector('#save').disabled"))
  await edit("document.querySelector('details').open = true")
  await waitFor(() => edit("!!document.querySelector('#assets button')"))
  await edit("document.querySelector('#assets button').click()")
  await waitFor(() => edit("document.querySelectorAll('#assets button').length === 2"))
  await run("document.querySelector('.view-choice').click()")
  await waitFor(() => guests().length === 0)
  await until("document.querySelector('.directory-entry[title^=Coast]')")
  await run("document.querySelector('.directory-entry[title^=Coast]').dispatchEvent(new MouseEvent('dblclick', { bubbles:true }))")
  await waitFor(() => guests().length === 2 && guests().every(page => !!page.getURL() && !page.isLoading()))
  const again = (win.contentView.children[0] as Electron.WebContentsView).webContents
  await waitFor(() => again.executeJavaScript("document.querySelectorAll('#timeline button').length === 4"))
  assert.match(await again.executeJavaScript("document.querySelector('footer').textContent"), /Recovered/)
  await again.executeJavaScript("document.querySelector('#discard').click();document.querySelector('#discard').click()")
  await waitFor(() => again.executeJavaScript("document.querySelectorAll('#timeline button').length === 2"))
  await run("document.querySelector('.view-choice').click()")
  await waitFor(() => guests().length === 0)
  console.log('Plugin isolation, scoped access, RPC, cleanup, CSV, video editing and workbench integration passed')
}
smoke().then(() => app.exit(0), error => { console.error(error); app.exit(1) })
