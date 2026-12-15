// Run after npm run build. Exercise the packaged desktop renderer, filesystem
// watcher and layout writer against a throwaway project, never the user's data.
const {app, ipcMain} = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {tmpdir} = require('node:os')
const {join} = require('node:path')
const {setTimeout:wait} = require('node:timers/promises')
const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'canvas-table-drag-')))
const profile = join(dir,'profile'), root = join(dir,'project'), folder = join(root,'tables')
fs.mkdirSync(profile)
app.setPath('userData',profile)
app.dock?.hide()
fs.writeFileSync(join(profile,'config.json'), JSON.stringify({root}))
function layout(path,items) {
  fs.mkdirSync(join(path,'.canvas'), {recursive:true})
  fs.writeFileSync(join(path,'.canvas/layout.json'),JSON.stringify({format:'canvas-file-browser/layout',version:1,items}))
}
layout(root,{tables:{x:100,y:80,width:800,height:540,scale:1}})
const files = ['a.csv','b.csv','c.tsv']
layout(folder,Object.fromEntries(files.map((name,i) => [name,{x:40+i*250,y:130,width:220,height:210}])))
files.forEach((name,i) => fs.writeFileSync(join(folder,name),'col'+i+'\nvalue'+i+'\n'))
const reads = []
const handle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (name, handler) => handle(name, async (...args) => {
  if (name === 'csv:read') {
    reads.push(args[1])
    await wait(120)
  }
  return handler(...args)
})
async function test(win) {
  const web = win.webContents
  const evaluate = code => web.executeJavaScript(code)
  await evaluate(`(() => {
    const ctx = document.querySelector('#stage').getContext('2d')
    const fillText = ctx.fillText.bind(ctx), fillRect = ctx.fillRect.bind(ctx)
    window.framesDrawn = []
    ctx.fillRect = (x,y,w,h) => {
      if (x===0 && y===0 && w>=ctx.canvas.clientWidth-1) framesDrawn.push({})
      fillRect(x,y,w,h)
    }
    ctx.fillText = (text,x,y,...args) => {
      const rect = ctx.canvas.getBoundingClientRect()
      if (framesDrawn.length) framesDrawn.at(-1)[text] = [x+rect.x,y+rect.y]
      fillText(text,x,y,...args)
    }
  })()`)
  const ready = 'framesDrawn.at(-1)?.col0 && framesDrawn.at(-1)?.col1 && framesDrawn.at(-1)?.col2'
  for (let i=0; i<100 && !(await evaluate(ready)); i++) await wait(40)
  assert.ok(await evaluate(ready), JSON.stringify(await evaluate('Object.keys(framesDrawn.at(-1)??{})')))
  const [left,top] = await evaluate('framesDrawn.at(-1).col0')
  const send = (type, dx, dy) => web.sendInputEvent({
    type,x:Math.round(left+16+dx),y:Math.round(top+5+dy),button:'left',clickCount:1,
    modifiers:type==='mouseUp' ? [] : ['leftButtonDown'],
  })
  const first = await evaluate('framesDrawn.length')
  send('mouseDown',0,0)
  await wait(40)
  send('mouseMove',0,50)
  await wait(80)
  send('mouseUp',0,50)
  await wait(750)
  const saved = JSON.parse(fs.readFileSync(join(folder,'.canvas/layout.json'),'utf8'))
  assert.notEqual(saved.items['a.csv'].y,130)
  const frames = await evaluate('framesDrawn.slice('+first+').map(frame => Object.keys(frame))')
  assert.ok(frames.length>0)
  for (const labels of frames) for (const i of [0,1,2]) assert.ok(labels.includes('col'+i),JSON.stringify(labels))
  assert.equal(reads.length,3)
  console.log('PASS desktop drag: %d frames, no missing table headers, %d total reads',frames.length,reads.length)
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Desktop test timeout')),20000)
app.on('quit', () => fs.rmSync(dir,{recursive:true,force:true}))
app.once('browser-window-created', (_event,win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0),fail))
})
require('../out/main/index.js')
