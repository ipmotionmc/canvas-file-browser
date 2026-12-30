// npm run build && node_modules/.bin/electron scripts/test-nodes.cjs
// Image, video and audio nodes on a real canvas with real input: add, write, leave, generate, fail, retry, regenerate.
// A local stand-in answers for the generation service. Needs ffmpeg.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-nodes-')))
const profile = join(tmp, 'profile'), root = join(tmp, '海岛日记')
mkdirSync(profile)
mkdirSync(join(root, '素材'), { recursive: true })
mkdirSync(join(root, '.canvas'))
writeFileSync(join(root, '.canvas', 'layout.json'), JSON.stringify({ format: 'canvas-file-browser/layout', version: 1, items: { 素材: { x: 40, y: 60, width: 620, height: 460, scale: .5 }, '说明.md': { x: 1500, y: 900, width: 300, height: 210, scale: .3 } } }))
writeFileSync(join(root, '说明.md'), '# 海岛日记')
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
process.env.PATH += ':/opt/homebrew/bin:/usr/local/bin'
const picture = (path, a, b) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=1280x720:c0=${a}:c1=${b}:n=2:seed=4`, '-frames:v', '1', path])
picture(join(tmp, 'made.png'), '#20435e', '#f0c48a')
picture(join(root, '素材', '灯塔.png'), '#5d8a78', '#d8c48a')
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))

const requests = []
let answer = null
const server = createServer(async (req, res) => {
  if (req.url === '/v1/capabilities') return res.end(JSON.stringify({ image: true, video: true, audio: false, references: true, prices: { 'nano-banana-2': { '1K': 30, '2K': 50 }, 'seedance-2.0': { '720p': 80 } } }))
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  requests.push(Buffer.concat(chunks).toString())
  const fail = await new Promise((ok) => { answer = ok })
  answer = null
  if (fail) { res.statusCode = 400; return res.end(JSON.stringify({ error: { kind: 'failed', message: fail } })) }
  res.end(JSON.stringify({ mime: 'image/png', data: readFileSync(join(tmp, 'made.png')).toString('base64') }) + '\n')
})

let step = 'start'
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (check, label) => {
    step = label
    for (let n = 0; n < 200; n++) { if (await (typeof check === 'string' ? run('!!(' + check + ')').catch(() => false) : check())) return; await wait(50) }
    throw Error('Timeout: ' + label + '\n' + await run("document.querySelector('.wb-space').innerText.slice(0,900)") + '\n' + files())
  }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(700); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const files = () => readdirSync(root).filter((n) => !n.startsWith('.') && n !== '素材' && n !== '说明.md').sort()
  const click = async (x, y, count = 1, button = 'left') => {
    web.sendInputEvent({ type: 'mouseMove', x, y })
    for (let n = 1; n <= count; n++) for (const type of ['mouseDown', 'mouseUp']) web.sendInputEvent({ type, x, y, button, clickCount: n })
    await wait(120)
  }
  const press = async (selector) => {
    await until(`document.querySelector(${JSON.stringify(selector)})`, selector)
    const [x, y] = await run(`(b=>[b.left+b.width/2,b.top+b.height/2].map(Math.round))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`)
    await click(x, y)
  }
  const type = async (text) => { await until("document.activeElement.closest('.seed-composer')", 'the prompt has the cursor'); await web.insertText(text); await wait(80) }
  const open = "document.querySelector('.seed-composer:not([hidden])')", closed = "!document.querySelector('.seed-composer')"
  const words = () => run(open + "?.querySelector('.cm-content').innerText ?? ''")
  const plain = async () => assert.doesNotMatch(await run("document.body.innerText+[...document.querySelectorAll('[title],[aria-label],[placeholder]')].map(e=>[e.title,e.getAttribute('aria-label'),e.placeholder].join(' ')).join(' ')"), /种子|草稿|配方/, 'the interface speaks of nodes only')
  const stage = () => run("(b=>({x:Math.round(b.left),y:Math.round(b.top),w:Math.round(b.width),h:Math.round(b.height)}))(document.querySelector('#stage').getBoundingClientRect())")
  const add = async (kind, x, y) => { await click(x, y, 2); await press(`.canvas-menu [data-command="add:${kind}"]`); await until(open, kind + ' node opens') }
  const made = (fail) => until(() => { if (!answer) return false; answer(fail); return true }, 'the service was asked')

  await until("document.querySelector('.view-choice') && document.querySelector('#directory-bar')", 'workspace')
  await run("document.querySelector('button[aria-label=\"收起 Agent 对话\"]')?.click()")
  await wait(900)
  const s = await stage()
  const at = (fx, fy) => [Math.round(s.x + s.w * fx), Math.round(s.y + s.h * fy)]
  const spare = at(.2, .8)

  // Blank canvas offers the three kinds. Leaving without a word leaves nothing behind.
  await click(...at(.72, .3), 2)
  await until("document.querySelector('.canvas-menu')", 'add menu')
  assert.deepEqual(await run("[...document.querySelectorAll('.canvas-menu button')].slice(0,3).map(b=>b.innerText.trim())"), ['图片', '视频', '音频'])
  await shot('1-add')
  await press('.canvas-menu [data-command="add:image"]')
  await until(open, 'image node opens')
  assert.equal(await run("document.querySelector('.gen-tabs')"), null, 'an image has no other modes')
  assert.equal(await run("document.querySelector('[name=seed-file-name]').placeholder"), '图片 1')
  await until("document.querySelector('.seed-composer .gen-price')?.innerText.trim() === '50 积分'", 'what it costs')
  await plain()
  await shot('2-empty')
  await click(...spare)
  await until(closed, 'an empty node goes away')
  assert.deepEqual(files(), [])

  // Leaving with words keeps them in the node, named after them.
  await add('image', ...at(.72, .3))
  await type('灯塔下的礁石，黄昏逆光')
  await click(...spare)
  await until(closed, 'written node closes')
  await until(() => files().join() === '灯塔下的礁石.seed.json', 'saved by itself')
  await wait(500)
  await shot('3-kept')

  // One click on the node brings its prompt back, without taking the keyboard.
  await click(...at(.72, .3))
  await until(open, 'the node opens again')
  assert.match(await words(), /灯塔下的礁石，黄昏逆光/)
  assert.equal(await run("!!document.activeElement.closest('.seed-composer')"), false)
  await shot('4-reopened')
  await press('.seed-composer .cm-content')
  await web.sendInputEvent({ type: 'keyDown', keyCode: 'End' }); web.sendInputEvent({ type: 'keyUp', keyCode: 'End' })
  await type('，海鸥掠过')
  await click(...spare)
  await until(closed, 'edited node closes')
  await until(() => /海鸥掠过/.test(JSON.parse(readFileSync(join(root, '灯塔下的礁石.seed.json'), 'utf8')).prompt), 'edit kept in place')

  // Renaming works on the name people see, and the result will carry it.
  await click(...at(.72, .3))
  await until(open, 'open before renaming')
  for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode: 'F2' })
  await until("document.querySelector('.rename input')", 'rename box')
  assert.equal(await run("document.querySelector('.rename input').value"), '灯塔下的礁石')
  await web.insertText('暮色')
  for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode: 'Enter' })
  await until(() => files().join() === '暮色.seed.json', 'renamed')
  await until(closed, 'the prompt box went away with the old name')
  await click(...spare)
  await wait(300)

  // Generate, fail, and go again in the same node.
  await click(...at(.72, .3))
  await until(open, 'ready to generate')
  await until("!document.querySelector('.seed-send').disabled", 'the service is configured')
  await press('.seed-send')
  await until(closed, 'generating')
  await shot('5-running')
  await made('画面描述不清楚')
  await until("/重试/.test(document.querySelector('.seed-summary')?.innerText)", 'failed node offers another try')
  await shot('6-failed')
  await plain()
  const before = files()
  await press('.seed-summary-resume')
  await made()
  await until(() => files().includes('暮色.png'), 'the retry lands in the same node')
  assert.deepEqual(before, ['暮色.seed.json'])
  assert.deepEqual(files(), ['暮色.png', '暮色.seed.json'])
  assert.equal(requests.length, 2)
  await until("document.querySelector('.seed-media-actions')", 'the node is a picture now')
  await wait(1500)

  // Selecting the finished picture shows its prompt below and the actions above, without a second click.
  const prompt = "/重新生成/.test(document.querySelector('.seed-node-panel')?.innerText)", place = selector => run(`(b=>({x:b.left,y:b.top,w:b.width,h:b.height}))(document.querySelector('${selector}').getBoundingClientRect())`)
  await until(prompt, 'prompt of a finished node'); await wait(700)
  const bar = await place('.seed-media-actions'), below = await place('.seed-node-panel')
  assert.ok(bar.y + bar.h < below.y, 'both are there, apart from each other')
  assert.ok(!(await run("document.activeElement.closest('.seed-node-panel')")), 'the keys still belong to the canvas')
  const picture = [Math.round(bar.x + bar.w / 2), Math.round((bar.y + bar.h + below.y) / 2)]
  await press('.seed-node-panel .origin-close'); await until("!document.querySelector('.seed-node-panel')", 'put away'); await wait(500)
  assert.equal(await run("!!document.querySelector('.seed-node-panel')"), false, 'and stays away')
  await press('.seed-media-actions [data-view=prompt]'); await until(prompt, 'by hand'); await press('.seed-media-actions [data-view=prompt]'); await until("!document.querySelector('.seed-node-panel')", 'and away by hand')
  await click(...spare); await until("!document.querySelector('.seed-media-actions')", 'nothing selected')
  // Held or dragged, it is being moved and not read.
  web.sendInputEvent({ type: 'mouseMove', x: picture[0], y: picture[1] }); web.sendInputEvent({ type: 'mouseDown', x: picture[0], y: picture[1], button: 'left', clickCount: 1 })
  await wait(700); assert.equal(await run("!!document.querySelector('.seed-node-panel')"), false, 'not while the button is held')
  web.sendInputEvent({ type: 'mouseUp', x: picture[0], y: picture[1], button: 'left', clickCount: 1 })
  await until(prompt, 'after a click on the picture'); await wait(700)
  await plain()
  await shot('7-finished')
  await run("[...document.querySelectorAll('.seed-node-panel footer button')].find(b=>b.innerText==='重新生成').click()")
  await until(open, 'a new node beside')
  assert.match(await words(), /海鸥掠过/)
  await shot('8-again')
  await press('.seed-composer .seed-cancel')
  await until(closed, 'closed untouched')
  assert.equal(files().length, 2, 'looking is not making')
  await run("[...document.querySelectorAll('.seed-node-panel footer button')].find(b=>b.innerText==='重新生成')?.click()")
  if (!(await run('!!' + open))) {
    await until("document.querySelector('.seed-node-panel footer')", 'prompt again')
    await run("[...document.querySelectorAll('.seed-node-panel footer button')].find(b=>b.innerText==='重新生成').click()")
  }
  await until(open + " && !document.querySelector('.seed-send').disabled", 'again')
  await press('.seed-send')
  await made()
  await until(() => files().includes('暮色-v2.png'), 'the second picture is its own node')
  await wait(1800)
  await shot('9-beside')

  // A video has two ways to be made. Audio is not offered here, so it leads to the settings.
  await add('video', ...at(.2, .7))
  assert.deepEqual(await run("[...document.querySelectorAll('.gen-tabs button')].map(b=>b.innerText)"), ['参考生成', '首尾帧'])
  await type('海浪拍打礁石')
  await shot('10-video')
  await add('audio', ...at(.55, .85))
  await until(() => files().includes('海浪拍打礁石.seed.json'), 'opening another node keeps the first')
  await until("/去设置/.test(document.querySelector('.seed-composer footer').innerText)", 'audio needs a service')
  await shot('11-audio')
  await press('.seed-setup')
  await until("document.querySelector('dialog[open], .settings, [class*=settings]')", 'settings')
  await shot('12-settings')
  await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")

  // The button above the canvas opens the same choices.
  assert.equal(await run("document.querySelector('.add-node').innerText.trim()"), '添加')
  console.log('PASS add, leave, reopen, edit, generate, fail, retry in place, regenerate beside, video modes, missing service')
}
const fail = async (error) => { console.error(step, error); const w = require('electron').BrowserWindow.getAllWindows()[0]; if (process.env.BOHU_TEST_SHOT && w) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'failed.png'), (await w.webContents.capturePage()).toPNG()); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 150000)
app.on('quit', () => { server.close(); rmSync(tmp, { recursive: true, force: true }) })
app.once('browser-window-created', (_event, win) => {
  // Out of sight, so a real pointer passing over it cannot take part.
  win.hide()
  win.setBounds({ x: 0, y: 0, width: 1500, height: 940 })
  win.webContents.setBackgroundThrottling(false)
  win.webContents.on('console-message', (e) => { if (/Error/.test(e.message)) console.log('page:', e.message) })
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
server.listen(0, '127.0.0.1', () => {
  process.env.CANVAS_MEDIA_SERVICE_URL = 'http://127.0.0.1:' + server.address().port
  process.env.CANVAS_MEDIA_SERVICE_TOKEN = 'test'
  // A packed build can be tested the same way.
  require(process.env.BOHU_PAYLOAD || '../out/main/index.js')
})
