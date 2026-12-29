// npm run build && node_modules/.bin/electron scripts/test-canvas-notes.cjs
// Titles of areas and free text, written by hand with real input: add, type, drag, resize, colour, undo, tidy up, group and reopen. Needs ffmpeg.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-notes-')))
const profile = join(tmp, 'profile'), root = join(tmp, '海岛日记')
mkdirSync(profile)
mkdirSync(join(root, '.canvas'), { recursive: true })
process.env.PATH += ':/opt/homebrew/bin:/usr/local/bin'
const colours = ['#20435e', '#f0c48a', '#5d8a78', '#d8c48a', '#a34d3f', '#e8d7c0']
const names = ['阿宁', '船长', '老猫', '灯塔', '码头', '礁石'].map(n => n + '.png')
names.forEach((name, i) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=1200x840:c0=${colours[i]}:c1=${colours[(i + 3) % 6]}:n=2:seed=${i}`, '-frames:v', '1', join(root, name)]))
const file = join(root, '.canvas', 'layout.json')
writeFileSync(file, JSON.stringify({ format: 'canvas-file-browser/layout', version: 1, canvas: { width: 1000, height: 700 },
  items: Object.fromEntries(names.map((name, i) => [name, { x: 80 + i % 3 * 300, y: 90 + Math.floor(i / 3) * 290, width: 240, height: 168, scale: .24 }])) }))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))

let step = 'start'
async function test(win) {
  const web = win.webContents, run = code => web.executeJavaScript(code)
  const until = async (check, label = String(check)) => {
    step = label
    for (let n = 0; n < 150; n++) { if (await (typeof check === 'string' ? run('!!(' + check + ')').catch(() => false) : check())) return; await wait(40) }
    throw Error('Timeout: ' + label + '\n' + await run('document.body.innerText.slice(-400)'))
  }
  const out = process.env.BOHU_TEST_SHOT
  const shot = async name => { if (out) { await wait(500); writeFileSync(join(out, name + '.png'), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const layout = () => JSON.parse(readFileSync(file, 'utf8')), notes = () => Object.values(layout().notes ?? {}), note = text => notes().find(n => n.text === text)
  const press = (keyCode, modifiers) => { for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode, modifiers }) }
  const mod = process.platform === 'darwin' ? 'meta' : 'control'
  const move = (x, y) => web.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
  const button = (type, x, y, clickCount = 1) => web.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount })
  const click = async (x, y, times = 1) => { move(x, y); for (let n = 1; n <= times; n++) { button('mouseDown', x, y, n); button('mouseUp', x, y, n); await wait(60) } }
  const drag = async (x, y, dx, dy) => {
    move(x, y); await wait(60); button('mouseDown', x, y)
    for (let n = 1; n <= 8; n++) { web.sendInputEvent({ type: 'mouseMove', x: Math.round(x + dx * n / 8), y: Math.round(y + dy * n / 8), button: 'left', modifiers: ['leftButtonDown'] }); await wait(20) }
    button('mouseUp', x + dx, y + dy); await wait(80)
  }
  const type = text => web.insertText(text)
  const box = selector => run(`(b => b && { x: b.left, y: b.top, w: b.width, h: b.height })(document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect())`)
  const tool = label => run(`document.querySelector('.note-tools [aria-label="${label}"]').click()`)
  const choose = async label => { await until(`[...document.querySelectorAll('.canvas-menu [role=menuitem]')].some(b => b.innerText.trim() === '${label}')`, 'menu ' + label); await run(`[...document.querySelectorAll('.canvas-menu [role=menuitem]')].find(b => b.innerText.trim() === '${label}').click()`) }

  await until("document.querySelector('#stage') && document.querySelector('#directory-bar')", 'workspace')
  await wait(1200)
  web.focus()
  const stage = await box('#stage')
  // Text: a double click on the blank canvas, words, a click elsewhere.
  const spot = { x: stage.x + stage.w / 2, y: stage.y + stage.h - 100 }
  await click(spot.x, spot.y, 2)
  await choose('文字')
  await until("document.activeElement?.classList.contains('note-field')", 'field')
  await type('第一幕：雨夜出海')
  press('Enter'); await wait(80)
  web.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' }); web.sendInputEvent({ type: 'char', keyCode: '\r' }); web.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
  await type('整体偏冷，灯塔是唯一的暖光')
  await shot('n1-typing')
  assert.equal(notes().length, 0, 'nothing is saved while it is typed')
  await click(stage.x + 30, stage.y + stage.h / 2)
  await until(() => notes().length === 1, 'saved')
  const [first] = notes()
  assert.match(first.text, /^第一幕：雨夜出海\n+整体偏冷，灯塔是唯一的暖光$/)
  assert.deepEqual([first.kind, first.auto, first.color], ['text', true, undefined])
  await until("!document.querySelector('.note-field')", 'field closes')

  // Select, colour, size, drag, undo.
  const at = async text => { // Its middle on screen: the tools sit centred above it.
    await until("document.querySelector('.note-tools')?.style.visibility === 'visible'", 'tools')
    const t = await box('.note-tools'); return { x: t.x + t.w / 2, y: t.y + t.h + 14 + 8 }
  }
  await click(spot.x + 4, spot.y)
  await shot('n2-selected')
  const grip = await at()
  await tool('黄色')
  await until(() => notes()[0]?.color === 'yellow', 'coloured')
  await until("!document.querySelector('.note-tools button:disabled')", 'ready')
  await tool('放大文字')
  await until(() => notes()[0]?.size > first.size * 1.2, 'larger')
  assert.ok(notes()[0].width > first.width)
  await until("!document.querySelector('.note-tools button:disabled')", 'ready again')
  await drag(grip.x, grip.y + 6, -160, -10)
  await until(() => notes()[0]?.x < first.x - 20, 'dragged')
  assert.equal(notes()[0].color, 'yellow')
  await wait(300)
  press('Z', [mod])
  await until(() => Math.abs(notes()[0]?.x - first.x) < 1, 'drag taken back')
  press('Z', [mod]); await wait(400); press('Z', [mod])
  await until(() => !notes()[0]?.color && Math.abs(notes()[0].size - first.size) < 1e-6, 'size and colour taken back')
  press('Z', [mod])
  await until(() => notes().length === 0, 'the text itself taken back')
  press('Z', [mod, 'shift'])
  await until(() => notes().length === 1, 'and written again')

  // An area around three selected pictures.
  await wait(400)
  await drag(stage.x + 12, stage.y + 14, stage.w - 40, stage.h * .36)
  await until("document.querySelector('.group-bar .group-title')", 'selection bar')
  await shot('n3-selection')
  await run("document.querySelector('.group-title').click()")
  await until("document.activeElement?.dataset.section", 'title field')
  await type('人物')
  press('Enter')
  await until(() => note('人物'), 'area saved')
  const area = note('人物'), inside = (n, i) => { const x = i.x + i.width / 2, y = i.y + i.height / 2; return x > n.x && x < n.x + n.width && y > n.y && y < n.y + n.height }
  assert.deepEqual(names.filter(name => inside(area, layout().items[name])), names.slice(0, 3))
  assert.equal(area.kind, 'section')
  await until("document.querySelector('.note-tools')?.style.visibility === 'visible'", 'tools of the area')
  await shot('n4-area')

  // Its title is what it is dragged by, and the pictures come along.
  const before = layout()
  const tools = await box('.note-tools')
  let title = { x: tools.x + 40, y: tools.y + tools.h + 14 + 12 }
  await drag(title.x, title.y, 60, 40)
  await until(() => note('人物').x > area.x + 5, 'area dragged')
  const after = layout(), dx = note('人物').x - area.x, dy = note('人物').y - area.y
  for (const name of names.slice(0, 3)) { assert.ok(Math.abs(after.items[name].x - before.items[name].x - dx) < 1e-6); assert.ok(Math.abs(after.items[name].y - before.items[name].y - dy) < 1e-6) }
  for (const name of names.slice(3)) assert.equal(after.items[name].x, before.items[name].x)
  await wait(300)
  press('Z', [mod])
  await until(() => Math.abs(note('人物').x - area.x) < 1e-6 && Math.abs(layout().items[names[0]].x - before.items[names[0]].x) < 1e-6, 'all of it taken back')
  assert.equal(readdirSync(root).filter(n => n.endsWith('.png')).length, 6, 'no file was touched')

  // Tidying up keeps the area together.
  await wait(300)
  press('Escape'); await wait(200)
  const corner = { x: stage.x + 16, y: stage.y + stage.h - 70 }
  move(corner.x, corner.y)
  web.sendInputEvent({ type: 'mouseDown', ...{ x: Math.round(corner.x), y: Math.round(corner.y) }, button: 'right', clickCount: 1 })
  web.sendInputEvent({ type: 'mouseUp', ...{ x: Math.round(corner.x), y: Math.round(corner.y) }, button: 'right', clickCount: 1 })
  await choose('画布布局'); await choose('排列为图片墙')
  await until(() => note('人物') && Math.abs(note('人物').x - area.x) > 1, 'tidied')
  const tidy = layout()
  assert.deepEqual(names.filter(name => inside(tidy.notes[Object.keys(tidy.notes).find(k => tidy.notes[k].text === '人物')], tidy.items[name])), names.slice(0, 3))
  await wait(600)
  press('0', [mod]); await wait(900)
  await shot('n5-tidy')

  // Grouping what is in the area takes its title along into the folder, and undo brings it back.
  await click(corner.x, corner.y)
  await drag(stage.x + 12, stage.y + 14, stage.w - 40, stage.h * .5)
  await until("document.querySelector('.selection-count')?.innerText.includes('3')", 'the area is selected')
  press('G', [mod])
  await until(() => readdirSync(root).filter(n => n.endsWith('.png')).length === 3, 'grouped')
  const made = readdirSync(root, { withFileTypes: true }).find(e => e.isDirectory() && !e.name.startsWith('.')).name
  await until(() => !note('人物'), 'the title left')
  assert.deepEqual(Object.values(JSON.parse(readFileSync(join(root, made, '.canvas', 'layout.json'), 'utf8')).notes).map(n => n.text), ['人物'])
  await wait(900)
  await shot('n6-folder')
  press('Z', [mod])
  await until(() => note('人物') && readdirSync(root).filter(n => n.endsWith('.png')).length === 6, 'back again')
  assert.ok(Math.abs(note('人物').x - Object.values(tidy.notes).find(n => n.text === '人物').x) < 1e-6)
  // Everything is still there after a reload.
  web.reload()
  await until("document.querySelector('#stage') && document.querySelector('#directory-bar')", 'reloaded')
  await wait(1500)
  assert.equal(notes().length, 2)
  await shot('n7-reloaded')
  console.log('PASS writing on the canvas, areas, dragging, tidying, grouping and undo')
}
const fail = error => { console.error('At ' + step + '\n', error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 90000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.once('did-finish-load', async () => { try { await test(win); app.exit(0) } catch (error) { fail(error) } })
})
require('../out/main/index.js')
