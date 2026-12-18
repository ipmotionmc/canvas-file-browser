import { z } from 'zod'
import { app, dialog, BrowserWindow, protocol, webContents } from 'electron'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { statEntry, listDir, resolveInput } from '../../src/main/localSource'
import { missingLayout } from '../../src/core/directoryLayout'
import { examples } from '../../src/main/plugins/examples'
import { PluginHost } from '../../src/main/plugins/host'
import { checkedPath } from '../../src/main/plugins/access'
import { streamFile } from '../../src/main/streamFile'
import { pluginScheme } from '../../src/main/plugins/runtime'

protocol.registerSchemesAsPrivileged([pluginScheme, 'cfb'].map(scheme => ({ scheme, privileges: {
  standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true,
} })))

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
  // The hidden smoke window still needs real frame and visibility updates.
  shell.setBackgroundThrottling(false)
  const guests = () => webContents.getAllWebContents().filter(page => page !== shell)
  await win.loadURL('data:text/html,<title>Shell</title>')
  const evaluate = (method: string, arg: object) => shell.executeJavaScript(
    'window.desktop.plugins.' + method + '(' + JSON.stringify(arg) + ')')
  for (const logic of [false, true]) {
    await writeFile(join(folder, 'plugin.json'), JSON.stringify({
      apiVersion: 1, id: 'test', name: 'Test', match: { extensions: ['.note'] },
      thumbnail: { label: 'Note', color: '#336699', provider: true }, logic,
    }))
    await writeFile(join(folder, 'view.html'), '<p>ready</p><script>window.postMessage("initializing", "*")</script>')
    await writeFile(join(folder, 'thumbnail.js'), 'window.run = input => ({title:input.text,pixels:new Uint8ClampedArray(256*160*4).fill(100)})')
    await writeFile(join(folder, 'logic.js'), 'window.run = (input, {signal,progress}) => { progress(0.5); if(input === "wait") return new Promise(resolve => signal.addEventListener("abort",()=>resolve(null))); if(input === "timeout") return new Promise(()=>{}); return input.toUpperCase() }')
    const key = randomUUID()
    const result = await evaluate('manage', { action: 'scan', root })
    const digest = result.items[0].digest
    await evaluate('manage', { action: 'enable', root, digest, enabled: true })
    const graphic = await shell.executeJavaScript('window.desktop.plugins.preview(' + JSON.stringify(target) + ',' + JSON.stringify(digest) + ')')
    assert.equal(graphic?.title, 'hello')
    assert.equal(graphic?.pixels?.[0], 100)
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
      assert.equal(await page.executeJavaScript(`(async () => {
        const controller = new AbortController()
        return bohu.run('wait', {signal:controller.signal,progress:n=>{ if(n===0.5)controller.abort() }}).catch(e=>e.name)
      })()`), 'AbortError')
      await page.executeJavaScript("void bohu.run('timeout')")
      await delay(16000)
      await waitFor(() => guests().length === 0)
      host.reset()
      continue
    }
    await evaluate('action', { action: 'hide', key })
    await waitFor(() => !view.getVisible())
    await evaluate('action', { action: 'close', key })
    await waitFor(() => guests().length === 0)
  }
  await cp('demo/plugin-workspace', join(root, 'demo'), { recursive: true })
  for (const [id, name] of [['csv-reader', 'Clips.csv'], ['cut-editor', 'Coast.cut']]) {
    const result = await evaluate('manage', { action: 'scan', root })
    const digest = result.items.find((item: { id: string }) => item.id === id).digest
    const key = randomUUID()
    await evaluate('manage', { action: 'enable', root, digest, enabled: true })
    const card = await shell.executeJavaScript('window.desktop.plugins.preview(' + JSON.stringify(join(root,'demo',name)) + ',' + JSON.stringify(digest) + ')')
    if (id === 'cut-editor') {
      assert.deepEqual(card.bars, [3, 3.25])
      assert.equal(card.pixels.length, 256 * 160 * 4)
      assert.equal(card.pixels[3], 0)
      assert.equal(card.pixels[(128 + 100 * 256) * 4 + 3], 255)
    } else assert.match(card.lines[0], /[A-Za-z]/)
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
  // The native canvas can request ordinary files before a package is enabled
  // or immediately after opting out. Serve only this disposable workspace.
  protocol.handle('cfb', async request => {
    try {
      const path = await checkedPath(currentRoot, decodeURIComponent(new URL(request.url).pathname.slice(1)))
      const entry = await statEntry(path, false)
      if (entry?.kind === 'file') return streamFile(request, path, 'application/octet-stream', entry.size)
    } catch { /* Unavailable test fixture. */ }
    return new Response(null, { status: 404 })
  })
  win.setSize(1280, 840)
  shell.ipc.handle('fs:root', () => statEntry(currentRoot, false))
  shell.ipc.handle('fs:list', async (_event, path) =>
    host.files(currentRoot, await listDir(path, await host.folders(currentRoot))))
  shell.ipc.handle('fs:resolve', async (_event, path) => {
    const result = await resolveInput(path, currentRoot, await host.folders(currentRoot))
    if (result.entry && result.inRoot && !result.hidden) await host.files(currentRoot, [result.entry])
    return result
  })
  shell.ipc.handle('menu:popup', (_event, items: Array<{ id?: string }>) =>
    items.some(item => item.id === 'plugins') ? 'plugins' : 'grid')
  shell.ipc.handle('fs:watch', () => {})
  shell.ipc.handle('fs:thumb', () => null)
  shell.ipc.handle('fs:currentTask', () => null)
  shell.ipc.handle('history:active', () => false)
  shell.ipc.handle('recording:status', () => ({ active: false, operations: 0, warnings: [] }))
  shell.ipc.handle('agent:snapshot', () => ({ sessions: [], installations: [{ provider: 'codex', available: true }] }))
  const session = {
    id: randomUUID(), title: 'Plugin test', cwd: currentRoot, projectRoot: currentRoot, provider: 'codex',
    messages: [], changes: [], requests: [], createdAt: 0, updatedAt: 0, status: 'idle', activity: '',
  }
  shell.ipc.handle('agent:create', (_event, _provider, cwd) => {
    assert.equal(cwd, currentRoot)
    return session
  })
  shell.ipc.handle('agent:send', async (_event, raw) => {
    const input = z.object({ text: z.string(), skill: z.object({ instructions: z.string() }) }).parse(raw)
    assert.match(input.skill.instructions, /thumbnail.js/)
    assert.equal(input.text, 'Build a note reader')
    const folder = join(currentRoot, '.canvas', 'plugins', 'notes')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'plugin.json'), JSON.stringify({
      apiVersion: 1, id: 'notes', name: 'Note reader', sample: 'new.note', match: { extensions: ['.note'] },
      thumbnail: { label: 'Note', color: '#336699' },
    }))
    await writeFile(join(folder, 'view.html'), '<main></main><script type="module">document.querySelector("main").textContent = await bohu.text()</script>')
    await writeFile(join(currentRoot, 'new.note'), 'Created by the build fixture')
    return { ...session, status: 'completed', updatedAt: Date.now() }
  })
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
  // Observe the real draw destination without reading cross-origin media
  // pixels. Native clicks must hit the same square at the current zoom.
  await run(`(() => {
    const canvas = document.querySelector('.wb-space canvas[tabindex]')
    const context = canvas.getContext('2d')
    const draw = context.drawImage
    context.drawImage = function (image, ...args) {
      if (image.width === 256 && image.height === 160 && args.length === 8 &&
          args[0] === 48 && args[2] === 160 && args[3] === 160) {
        const rect = canvas.getBoundingClientRect()
        const p = this.getTransform().transformPoint({ x:args[4]+args[6]/2, y:args[5]+args[7]/2 })
        window.iconCenter = { x:Math.round(rect.left+p.x*rect.width/canvas.width),
                              y:Math.round(rect.top+p.y*rect.height/canvas.height) }
      }
      return draw.call(this, image, ...args)
    }
  })()`)
  await run("document.querySelector('.project-search-open + button').click()")
  await until("document.querySelector('.plugin-center article:last-child button:not(:disabled)')")
  await run("document.querySelector('.plugin-center article:last-child button').click()")
  await until("document.querySelector('.plugin-center article:last-child button[aria-pressed=true]:not(:disabled)')")
  await run("document.querySelector('.plugin-center footer button').click()")
  await until("document.querySelector('.agent-dock .agent-skill')")
  await until('window.iconCenter')
  await delay(350)
  const point = z.object({ x: z.number(), y: z.number() }).parse(await run('window.iconCenter'))
  for (const clickCount of [1, 2]) {
    for (const type of ['mouseDown', 'mouseUp'] as const)
      shell.sendInputEvent({ type, button: 'left', clickCount, ...point })
    await delay(35)
  }
  await until("document.querySelector('.plugin-tab')")
  await waitFor(() => guests().length === 2 && guests().every(page => !!page.getURL() && !page.isLoading()))
  const editor = (win.contentView.children[0] as Electron.WebContentsView)
  await waitFor(() => editor.getVisible() && editor.webContents.executeJavaScript("document.querySelector('video')?.readyState >= 2"))
  const edit = (script: string) => editor.webContents.executeJavaScript(script)
  editor.webContents.setBackgroundThrottling(false)
  await waitFor(() => edit("document.querySelector('#timeline canvas')?.width > 0"))
  await edit(`(() => {
    const scrub = document.querySelector('#scrub')
    scrub.value = '1.25'
    scrub.dispatchEvent(new Event('input'))
  })()`)
  await waitFor(() => edit("Math.abs(document.querySelector('video').currentTime - 1.5) < .01 && !document.querySelector('#split').disabled"))
  for (const [action, count] of [['split', 3], ['undo', 2], ['redo', 3], ['undo', 2]] as const) {
    await edit("document.getElementById('" + action + "').click()")
    await waitFor(() => edit("document.querySelectorAll('#timeline button').length === " + count + " && !document.querySelector('#save').disabled"))
    assert.match(await edit("document.querySelector('output').textContent"), /6.25s/)
    if (count === 3) {
      assert.equal(await edit("document.querySelector('#start').valueAsNumber"), 1.5)
      assert.equal(await edit("document.querySelector('#end').valueAsNumber"), 3.25)
    }
  }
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
  await waitFor(() => again.executeJavaScript("document.querySelectorAll('#timeline button').length === 2 && document.querySelector('#discard').disabled"))
  await again.executeJavaScript("document.querySelector('#duplicate').click()")
  await waitFor(() => again.executeJavaScript("!document.querySelector('#save').disabled"))
  // Exercise both native choices against the disposable copy only.
  const directory = join(currentRoot, 'Coast.cut')
  const marker = join(directory, 'timeline.json')
  const original = dialog.showMessageBox
  const choices = [3, 1, 1]
  try {
    Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: async (_win: BrowserWindow, opts: Electron.MessageBoxOptions) => {
      assert.ok(opts.detail?.endsWith(directory) || opts.detail?.endsWith(marker))
      return { response: choices.shift() }
    } })
    const leave = 'window.desktop.plugins.leave(' + JSON.stringify(directory) + ')'
    assert.equal(await run(leave), false)
    assert.equal(await run(leave), true)
    const result = z.object({ clips: z.array(z.unknown()) }).parse(JSON.parse(await readFile(marker, 'utf8')))
    assert.equal(result.clips.length, 3)
    assert.equal(choices.length, 0)
  } finally {
    Object.defineProperty(dialog, 'showMessageBox', { configurable: true, value: original })
  }
  await run("document.querySelector('.view-choice').click()")
  await waitFor(() => guests().length === 0)
  await run(`(() => {
    const field = document.getElementById('agent-prompt')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'Build a note reader')
    field.dispatchEvent(new Event('input', {bubbles:true}))
  })()`)
  await until("document.querySelector('.agent-send:not(:disabled)')")
  await run("document.querySelector('.agent-send').click()")
  await until("document.querySelector('.plugin-results')?.textContent.includes('Note reader')")
  assert.equal(guests().length, 0)
  await run("document.querySelector('.plugin-results button:last-child').click()")
  await until("document.querySelector('.plugin-center article button[aria-pressed=false]:not(:disabled)')")
  await run("document.querySelector('.plugin-center article button[aria-pressed=false]').click()")
  await until("document.querySelector('.plugin-center section:first-of-type article div:not(.plugin-actions) button:not(:disabled)')")
  await run("document.querySelector('.plugin-center section:first-of-type article div:not(.plugin-actions) button').click()")
  await waitFor(() => win.contentView.children.length === 1)
  const sample = (win.contentView.children[0] as Electron.WebContentsView).webContents
  await waitFor(() => !!sample.getURL() && !sample.isLoading())
  await waitFor(() => sample.executeJavaScript("document.body.innerText.includes('Created by the build fixture')"))
  assert.equal(guests().length, 1)
  await run("document.querySelector('.plugin-native').click()")
  await waitFor(() => guests().length === 0)
  assert.equal((await host.files(currentRoot, [(await statEntry(join(currentRoot,'new.note')))!]))[0].plugin, undefined)
  console.log('Plugin isolation, scoped access, RPC, cleanup, CSV, video editing and workbench integration passed')
}
smoke().then(() => app.exit(0), error => { console.error(error); app.exit(1) })
