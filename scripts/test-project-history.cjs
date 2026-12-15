// Run after npm run build. Uses isolated app data and no agent or network calls.
const { app, dialog } = require('electron')
const { spawnSync } = require('node:child_process')
const { appendFileSync, truncateSync, statSync, readdirSync, existsSync } = require('node:fs')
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

// Keep the media smoke test runnable without a provider, network or test asset.
// A valid MP4 free-space box pushes the file past the old 64 MiB take budget.
const movie = join(root, 'sample.mp4')
const canPlay =
  spawnSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=160x120:r=12',
    '-t',
    '4',
    '-c:v',
    'libx264',
    '-movflags',
    '+faststart',
    movie,
  ]).status === 0
if (!canPlay) writeFileSync(movie, 'fixture')
const free = Buffer.alloc(8)
free.writeUInt32BE(72 * 1024 ** 2)
free.write('free', 4)
const padded = statSync(movie).size + free.readUInt32BE()
appendFileSync(movie, free)
truncateSync(movie, padded)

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
  const resource = Object.values(bundle.resources).find((r) => r.mime === 'video/mp4')
  assert.equal(resource.size, padded)
  assert.equal(resource.encoding, 'external')
  assert.equal(resource.data, '')
  assert.ok(list.bytes >= padded)
  const url = 'cfb://history/' + bundle.id + '/' + resource.sha256
  const range = await read(`(async()=>{
    const response = await fetch('${url}',{headers:{Range:'bytes=-128'}})
    return [response.status,response.headers.get('Content-Range'),(await response.arrayBuffer()).byteLength]
  })()`)
  assert.deepEqual(range, [206, 'bytes ' + (padded - 128) + '-' + (padded - 1) + '/' + padded, 128])
  assert.equal(await read(`fetch('${url}',{headers:{Range:'bytes=${padded}-'}}).then(r=>r.status)`), 416)
  assert.equal(
    await read(
      `fetch('cfb://history/auto-00000000-0000-0000-0000-000000000000/${resource.sha256}').then(r=>r.status)`
    ),
    404
  )
  await read("document.querySelector('.history-row').click()")
  async function until(expression) {
    for (let i = 0; i < 120; i++) {
      if (await read(expression)) return
      await wait(50)
    }
    throw Error('Timed out ' + expression)
  }
  await until("document.querySelector('.canvas-count')?.textContent==='4 个文件'")
  await read(
    `(()=>{const i=document.querySelector('.timeline-line input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,0);i.dispatchEvent(new Event('input',{bubbles:true}))})()`
  )
  await until("document.querySelector('.canvas-count')?.textContent==='3 个文件'")
  await read("document.querySelector('.open-code').click()")
  await until("document.querySelectorAll('.source-nav nav button').length===2")
  await read("document.querySelector('.source-nav [title$=cjs]').click()")
  await until("document.querySelector('.cm-content')?.innerText.includes('480')")
  await read("document.querySelector('.source-nav [title$=ts]').click()")
  await until("document.querySelector('.cm-content')?.innerText.includes('fps')")
  await read("document.querySelector('[aria-label=关闭文件预览]').click()")
  await until("document.querySelector('.canvas-count')")
  assert.equal(await read("document.querySelector('.canvas-count')?.textContent"), '3 个文件')
  assert.equal((await read('window.projectHistory.configure(false)')).enabled, false)
  assert.equal(await run('window.desktop.history.active()'), false)
  rmSync(movie)
  if (canPlay) {
    const played = await read(`new Promise((resolve,reject)=>{
      const v=document.createElement('video')
      v.muted=true
      v.onloadedmetadata=()=>{v.currentTime=2}
      v.onseeked=()=>v.play().catch(reject)
      v.ontimeupdate=()=>{if(v.currentTime>2.05){v.pause();resolve(true)}}
      v.onerror=()=>reject(Error(v.error.message))
      v.src='${url}'
    })`)
    assert.equal(played, true)
    console.log('Archived MP4 plays and seeks after deletion of the original')
  }
  const previous = dialog.showOpenDialog
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  try {
    assert.ok(
      await read(
        `window.projectHistory.exportFolder(${id},${bundle.operations.length},${JSON.stringify(bundle.presentation.segments)})`
      )
    )
    const destination = join(
      dir,
      readdirSync(dir).find((n) => n.startsWith('创作回放-'))
    )
    assert.ok(existsSync(join(destination, 'project.canvas-replay.json')))
    assert.equal(statSync(join(destination, 'replay-media', resource.sha256 + '.mp4')).size, padded)
  } finally {
    dialog.showOpenDialog = previous
  }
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
