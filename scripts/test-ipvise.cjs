// Run after npm run build. Test the packaged browser preload in a separate,
// offline Electron session. Only the native folder picker is stubbed.
const { app, BrowserWindow, WebContentsView, dialog, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { tmpdir } = require('node:os')
const { buildSync } = require('esbuild')

const dir = fs.mkdtempSync(join(tmpdir(), 'canvas-ipvise-'))
app.setPath('userData', join(dir, 'userData'))
app.dock?.hide()
const project = '00000000-0000-4000-8000-123456789abc'
const page = 'https://app.ipvise.ai/project/' + project
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=', 'base64')
const fixture = `<!DOCTYPE html><meta charset="utf-8">
  <div class="react-flow__viewport" style="transform-origin:0 0;transform:translate(74px,38px) scale(.5)">
    <div class="react-flow__node react-flow__node-text" data-id="a"
         style="position:absolute;left:-42px;top:60px;width:200px;height:100px">
      <div data-base-node><span title="文稿"></span><div data-slot="text-area">第一幕</div></div>
    </div>
    <div class="react-flow__node react-flow__node-image" data-id="b"
         style="position:absolute;left:200px;top:40px;width:120px;height:80px">
      <input data-label-input title="样片"><div data-slot="preview-area"><img src="/sample.png"></div>
    </div>
    <svg><g class="react-flow__edge" data-id="e" aria-label="Edge from a to b"></g></svg>
  </div>`

async function run() {
  const outfile = join(dir, 'host.cjs')
  buildSync({entryPoints:['src/main/ipvise/browser.ts'], outfile, bundle:true, platform:'node',
    external:['electron'], tsconfig:'tsconfig.node.json'})
  const { exportPage } = require(outfile)
  const isolated = session.fromPartition('export-fixture')
  isolated.protocol.handle('https', request => {
    if (request.url === page) return new Response(fixture, {headers:{'Content-Type':'text/html'}})
    if (request.url === 'https://app.ipvise.ai/sample.png') return new Response(png, {headers:{'Content-Type':'image/png'}})
    return new Response(null, {status:404})
  })
  const win = new BrowserWindow({show:false})
  const view = new WebContentsView({webPreferences:{
    session:isolated, sandbox:true, contextIsolation:true, nodeIntegration:false, preload:resolve('out/preload/browser.js'),
  }})
  win.contentView.addChildView(view)
  const tab = view.webContents
  let pickers = 0
  dialog.showOpenDialog = async () => {
    pickers++
    return {canceled:false, filePaths:[dir]}
  }
  try {
    await tab.loadURL(page)
    const signal = AbortSignal.timeout(10000)
    await assert.rejects(exportPage(win, tab, project, 'copied', signal), /框选/)
    assert.equal(pickers,0)
    const result = await exportPage(win, tab, project, 'loaded', signal)
    assert.equal(pickers,1)
    assert.equal(result.nodes,2)
    assert.equal(result.edges,1)
    assert.equal(result.previews,1)
    const read = name => fs.readFileSync(join(result.path, name))
    assert.equal(read('01 文稿.md').toString(), '第一幕')
    assert.deepEqual(read('02 样片 · 预览.png'), png)
    const layout = JSON.parse(read('.canvas/layout.json'))
    assert.deepEqual(layout.items['01 文稿.md'],{x:-42,y:60,width:200,height:100,z:0})
    assert.equal(tab.ipc.listenerCount('ipvise:result'),0)
    console.log('PASS offline Electron export: preload, IPC, zoom, text, preview, links, layout')
  } finally {
    tab.close()
    win.destroy()
  }
}
app.on('window-all-closed', () => {})
app.whenReady().then(run).then(() => app.exit(0), error => {console.error(error);app.exit(1)})
app.on('quit', () => fs.rmSync(dir,{recursive:true,force:true}))
