import { app, BrowserWindow, protocol, webContents } from 'electron'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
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
  const host = new PluginHost(data, () => root, examples)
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
    await writeFile(join(folder, 'view.html'), '<p>ready</p>')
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
    if (logic) assert.equal(await page.executeJavaScript("bohu.run('hello')"), 'HELLO')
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
  console.log('Plugin isolation, scoped access, RPC, cleanup, CSV and video editing passed')
}
smoke().then(() => app.exit(0), error => { console.error(error); app.exit(1) })
