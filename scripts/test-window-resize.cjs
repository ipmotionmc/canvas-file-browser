// Run with Electron after building. Use a temporary profile and a hidden
// window so the test never sends pointer input to the user's own desktop.
const { app, screen } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

if (process.platform !== 'darwin') {
  console.log('The extended window edges apply to macOS only')
  app.exit(0)
}
const dir = fs.mkdtempSync(join(tmpdir(), 'canvas-window-'))
const profile = join(dir, 'profile')
const root = join(dir, 'project')
fs.mkdirSync(profile)
fs.mkdirSync(root)
fs.writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
app.setPath('userData', profile)
app.dock?.hide()

async function test(win) {
  const web = win.webContents
  const read = (code) => web.executeJavaScript(code)
  // Bounds changes cross the renderer/main process boundary. Wait for the
  // actual drag events before sampling geometry on a busy desktop.
  const received = (action) => new Promise((resolve) => {
    const listener = (_event, phase) => {
      if (phase !== action) return
      web.ipc.removeListener('window:resize', listener)
      resolve()
    }
    web.ipc.on('window:resize', listener)
  })
  const { x, y } = screen.getPrimaryDisplay().workArea
  const original = { x: x + 50, y: y + 50, width: 960, height: 610 }
  const sizes = [original.width, original.height]
  assert.equal(await read("document.querySelectorAll('.window-edges > div').length"), 8)
  for (const edge of ['e', 's', 'n', 'w', 'se', 'sw', 'ne', 'nw']) {
    win.setBounds(original)
    await wait(100)
    const corner = edge.length === 2
    const inset = corner ? 12 : 7
    const px = edge.includes('e') ? sizes[0] - inset : edge.includes('w') ? inset : 470
    const py = edge.includes('s') ? sizes[1] - inset : edge.includes('n') ? inset : 330
    const info = await read(`(() => {
      const handle = document.elementFromPoint(${px}, ${py})
      return [handle?.dataset.edge, getComputedStyle(handle).cursor, getComputedStyle(handle).webkitAppRegion]
    })()`)
    assert.deepEqual(info, [edge, edge + '-resize', 'no-drag'])
    const send = (type, dx, dy) => {
      const current = win.getBounds()
      const globalX = original.x + px + dx
      const globalY = original.y + py + dy
      web.sendInputEvent({
        type,
        x: globalX - current.x,
        y: globalY - current.y,
        globalX,
        globalY,
        button: 'left',
        clickCount: 1,
        modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [],
      })
    }
    const started = received(edge)
    send('mouseDown', 0, 0)
    await started
    assert.equal(await read("document.querySelector('.window-edges').dataset.dragging"), edge)
    const moved = received('move')
    send('mouseMove', 16, 9)
    await moved
    const mid = win.getBounds()
    assert.notDeepEqual(mid, original)
    const released = received('end')
    send('mouseUp', 38, 26)
    await released
    assert.deepEqual(
      win.getBounds(),
      {
        x: original.x + (edge.includes('w') ? 38 : 0),
        y: original.y + (edge.includes('n') ? 26 : 0),
        width: original.width + (edge.includes('w') ? -38 : edge.includes('e') ? 38 : 0),
        height: original.height + (edge.includes('n') ? -26 : edge.includes('s') ? 26 : 0),
      },
      edge
    )
    assert.equal(await read("document.querySelector('.window-edges').dataset.dragging"), undefined)
  }
  const hit = (x, y) => read(`document.elementFromPoint(${x}, ${y})?.closest('.window-edges') != null`)
  assert.equal(await hit(7, 300), true)
  assert.equal(await hit(10, 300), false)
  assert.equal(await hit(470, 12), false)
  // The last toolbar button used to be separated from the resize strip
  // by a 2px strip where macOS moved the entire window.
  for (const width of [960, 1291]) {
    win.setBounds({ ...original, width })
    await wait(100)
    const right = await read('innerWidth')
    assert.equal(await hit(right - 10, 22), true)
    assert.equal(await hit(right - 11, 22), false)
    const hover = async inset => {
      web.sendInputEvent({ type: 'mouseMove', x: right - inset, y: 300 })
      await wait(50)
      return hit(right - inset, 300)
    }
    assert.equal(await hover(14), false)
    assert.equal(await hover(9), false)
    assert.equal(await hover(8), true)
    assert.equal(await hover(9), true)
    assert.equal(await hover(10), true)
    assert.equal(await hover(11), false)
  }
  // Check the renderer's fullscreen state without switching the user's Space.
  web.send('window:resize-enabled', false)
  await wait(50)
  assert.equal(await hit(7, 300), false)
  web.send('window:resize-enabled', true)
  await wait(50)
  assert.equal(await hit(7, 300), true)
  web.sendInputEvent({ type: 'mouseDown', x: 7, y: 300, button: 'left', clickCount: 1 })
  await wait(50)
  await read('window.dispatchEvent(new Event("blur"))')
  assert.equal(await read("document.querySelector('.window-edges').dataset.dragging"), undefined)
  console.log('All eight grips, pointer capture, bounds, fullscreen visibility and blur passed')
}
const fail = (e) => {
  console.error(e)
  app.exit(1)
}
setTimeout(() => fail(Error('Window resize test timed out')), 20000)
app.on('quit', () => fs.rmSync(dir, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
