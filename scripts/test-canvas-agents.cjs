// npm run build && node_modules/.bin/electron scripts/test-canvas-agents.cjs
// Two agents and a user on one canvas: pictures of it, arranging, cursors, disk edits and undo. A stand-in for Codex
// speaks the real protocol, and the window stays hidden with throttling on, as when the user is in another app. Needs ffmpeg.
const { app, nativeImage } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, renameSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-canvas-')))
const profile = join(tmp, 'profile'), root = join(tmp, '海岛日记')
mkdirSync(profile)
mkdirSync(join(root, '素材'), { recursive: true })
process.env.PATH = [tmp, process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].join(delimiter)
const colours = ['#20435e', '#f0c48a', '#5d8a78', '#d8c48a', '#a34d3f', '#e8d7c0', '#38536e', '#9ab6c4']
const names = ['人物-阿宁', '人物-船长', '场景-灯塔', '场景-码头', '场景-礁石', '道具-罗盘', '道具-信件', '人物-老猫']
names.forEach((name, i) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=${i % 3 ? '1280x720' : '720x1080'}:c0=${colours[i]}:c1=${colours[(i + 3) % 8]}:n=2:seed=${i}`, '-frames:v', '1', join(root, '素材', name + '.png')]))
// Left in a heap, as after a day of generating.
const items = Object.fromEntries(names.map((name, i) => [name + '.png', { x: 60 + i * 70 % 330, y: 90 + i * 53 % 260, width: 300, height: 210, scale: .3 }]))
mkdirSync(join(root, '素材', '.canvas'))
const format = { format: 'canvas-file-browser/layout', version: 1 }
writeFileSync(join(root, '素材', '.canvas', 'layout.json'), JSON.stringify({ ...format, items }))
writeFileSync(join(root, '说明.md'), '# 海岛日记\n\n六个镜头。')
writeFileSync(join(root, '分镜.csv'), '镜号,画面\n1,灯塔\n2,码头\n')
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
writeFileSync(join(tmp, 'codex'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 99.1.0'); process.exit(0) }
const fs = require('node:fs'), base = ${JSON.stringify(tmp)}
const send = data => console.log(JSON.stringify(data))
let next = 100, threadId = 't' + process.pid
const waiting = new Map()
const call = (tool, args) => new Promise(ok => { const id = next++; waiting.set(id, ok); send({ id, method: 'item/tool/call', params: { threadId, turnId: 'u1', callId: 'c' + id, tool, arguments: args } }) })
require('node:readline').createInterface({ input: process.stdin }).on('close', () => process.exit()).on('line', async line => {
 const m = JSON.parse(line)
 if (m.method === undefined) { waiting.get(m.id)?.(m.result); return }
 if (m.id === undefined) return
 if (m.method === 'thread/start') { fs.writeFileSync(base + '/thread.json', JSON.stringify(m.params)); return send({ id: m.id, result: { thread: { id: threadId }, model: 'test' } }) }
 if (m.method === 'thread/resume') { threadId = m.params.threadId; return send({ id: m.id, result: { thread: { id: threadId }, model: 'test' } }) }
 if (m.method !== 'turn/start') return send({ id: m.id, result: { data: [] } })
 const text = m.params.input[0].text, who = /乙/.test(text) ? 'b' : 'a'
 fs.writeFileSync(base + '/prompt-' + who, text)
 send({ id: m.id, result: { turn: { id: 'u1' } } })
 for (let n = 1;; n++) {
  const at = who + '-' + n
  while (!fs.existsSync(base + '/ask-' + at)) await new Promise(r => setTimeout(r, 15))
  const { tool, args, item, end } = JSON.parse(fs.readFileSync(base + '/ask-' + at))
  fs.rmSync(base + '/ask-' + at)
  if (end) break
  const result = item ? (send({ method: item.method, params: { threadId, item: item.value } }), {}) : await call(tool, args)
  fs.writeFileSync(base + '/tmp-' + at, JSON.stringify(result)); fs.renameSync(base + '/tmp-' + at, base + '/answer-' + at)
 }
 send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', id: 'done' + Date.now(), text: '整理好了' } } })
 send({ method: 'turn/completed', params: { threadId, turn: { id: 'u1', status: 'completed' } } })
})
`, { mode: 0o700 })

let step = 'start'
async function test(win) {
  const web = win.webContents, run = code => web.executeJavaScript(code)
  const until = async (check, label = check) => {
    step = label
    for (let n = 0; n < 250; n++) { if (await (typeof check === 'string' ? run('!!(' + check + ')').catch(() => false) : check())) return; await wait(40) }
    throw Error('Timeout: ' + label + '\n' + await run('document.body.innerText.slice(-600)'))
  }
  const out = process.env.BOHU_TEST_SHOT
  const shot = async name => { if (out) { await wait(700); writeFileSync(join(out, name + '.png'), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const count = { a: 0, b: 0 }
  const ask = async (who, request) => {
    step = JSON.stringify(request)
    const at = who + '-' + ++count[who]
    writeFileSync(join(tmp, 'ask.tmp' + at), JSON.stringify(request)); renameSync(join(tmp, 'ask.tmp' + at), join(tmp, 'ask-' + at))
    if (request.end) return
    for (let i = 0; i < 1500 && !existsSync(join(tmp, 'answer-' + at)); i++) await wait(20)
    return JSON.parse(readFileSync(join(tmp, 'answer-' + at), 'utf8'))
  }
  const use = async (who, tool, args) => {
    const { success, contentItems } = await ask(who, { tool, args })
    return { ok: success, ...JSON.parse(contentItems[0].text), image: contentItems[1]?.imageUrl }
  }
  const picture = (result, name) => {
    assert.match(result.image, /^data:image\/jpeg;base64,/)
    const data = Buffer.from(result.image.split(',')[1], 'base64')
    if (out) writeFileSync(join(out, name + '.jpg'), data)
    const image = nativeImage.createFromBuffer(data), size = image.getSize(), pixels = image.toBitmap()
    return { size, at: (x, y) => { const i = (Math.round(y) * size.width + Math.round(x)) * 4; return [pixels[i + 2], pixels[i + 1], pixels[i]] } }
  }
  const layout = dir => JSON.parse(readFileSync(join(root, dir, '.canvas', 'layout.json'), 'utf8')).items
  const start = (title) => run(`window.desktop.agent.create('codex', ${JSON.stringify(root)}).then(async s => { await window.desktop.agent.rename(s.id, ${JSON.stringify(title)}); await window.desktop.agent.send({ sessionId: s.id, text: ${JSON.stringify(title)}, references: [] }); return s.id })`)
  const cursor = name => `[...document.querySelectorAll('.agent-cursor')].find(c => c.innerText.includes(${JSON.stringify(name)}) && !c.hasAttribute('data-leaving'))`

  await until("document.querySelector('#stage') && document.querySelector('#directory-bar') && document.querySelector('#agent-prompt')", 'workspace')
  await wait(1200)
  const stage = await run("(b=>({x:b.left,y:b.top,w:b.width,h:b.height}))(document.querySelector('#stage').getBoundingClientRect())")

  // The agent knows of the canvas before it asks, and what the user has selected.
  await start('整理素材 甲')
  await until(() => existsSync(join(tmp, 'prompt-a')), 'first prompt')
  const thread = JSON.parse(readFileSync(join(tmp, 'thread.json'), 'utf8'))
  assert.match(thread.developerInstructions, /右侧看着一块画布/)
  assert.deepEqual(['canvas_look', 'canvas_edit', 'workspace_browser'].filter(n => !thread.dynamicTools.some(t => t.name === n)), [])

  // A picture of the whole project and of one folder. Neither moves the user's view.
  const zoom = await run("document.querySelector('.canvas-dock')?.innerText")
  const whole = await use('a', 'canvas_look', { path: '.' })
  assert.ok(whole.ok, JSON.stringify(whole))
  assert.deepEqual(whole.items.map(i => i.name).sort(), ['分镜.csv', '素材/', '说明.md'])
  picture(whole, 'agent-project')
  const heap = await use('a', 'canvas_look', { path: '素材' })
  assert.ok(heap.overlapping.length >= 5)
  const seen = picture(heap, 'agent-heap')
  assert.deepEqual([seen.size.width, seen.size.height], heap.picture.size)
  // The picture shows the files: the colours on top of the heap are the ones of the last file.
  const screen = await use('a', 'canvas_look', {})
  picture(screen, 'agent-screen')
  assert.equal(await run("document.querySelector('.canvas-dock')?.innerText"), zoom, 'the view stays')
  assert.equal(await run("document.querySelectorAll('.agent-picture').length"), 0)
  await until(cursor('整理素材 甲'), 'first cursor')

  // Names and contents together, without a shell command that needs an answer from the user.
  const sheet = await use('a', 'canvas_look', { path: '素材', sheet: true })
  assert.deepEqual([sheet.sheet.names.length, sheet.sheet.total, sheet.sheet.next], [8, 8, undefined])
  picture(sheet, 'agent-sheet')
  assert.match((await use('a', 'canvas_look', { path: '素材', sheet: true, from: 8 })).picture, /后面没有更多/)

  const before = layout('素材')
  const tidy = await use('a', 'canvas_edit', { steps: [{ action: 'arrange', path: '素材', clusters: [['人物-阿宁.png', '人物-船长.png', '人物-老猫.png'], ['场景-灯塔.png', '场景-码头.png', '场景-礁石.png']] }] })
  assert.ok(tidy.ok, JSON.stringify(tidy))
  const after = await use('a', 'canvas_look', { path: '素材' })
  assert.equal(after.overlapping, undefined)
  const clean = picture(after, 'agent-tidy')
  const pictures = after.picture.pixels.filter(([path]) => path.endsWith('.png'))
  for (const [path, x, y, w, h] of pictures) {
    const [r, g, b] = clean.at(x + w / 2, y + h / 2)
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) > 8 || Math.min(r, g, b) < 225, path + ' is drawn, not blank: ' + [r, g, b])
  }
  assert.equal(pictures.length, 8)
  await until("document.querySelector('.toast')?.innerText.includes('整理素材 甲') && document.querySelector('.toast').innerText.includes('撤销')", 'toast with undo')
  await shot('1-tidy')

  // With the window in view, the change is made by hand: the cursor carries things over instead of a jump.
  web.setBackgroundThrottling(false)
  await until("document.visibilityState === 'visible'", 'window counts as visible')
  await use('a', 'canvas_edit', { steps: [{ action: 'undo' }] })
  await wait(3000)
  await run(`window.trail = []; window.track = setInterval(() => { const c = ${cursor('甲')}, m = c?.hasAttribute('data-on') && /translate\\(([-\\d.]+)px, ?([-\\d.]+)px/.exec(c.style.transform); window.trail.push(m ? [+m[1], +m[2]] : null) }, 16)`)
  const again = use('a', 'canvas_edit', { steps: [{ action: 'arrange', path: '素材', clusters: [['人物-阿宁.png', '人物-船长.png', '人物-老猫.png'], ['场景-灯塔.png', '场景-码头.png', '场景-礁石.png']] }] })
  for (let i = 0; out && i < 9; i++) { writeFileSync(join(out, 'motion-' + i + '.png'), (await web.capturePage(undefined, { stayHidden: true })).toPNG()); await wait(180) }
  assert.ok((await again).ok)
  await wait(3200)
  const small = await use('a', 'canvas_edit', { steps: [{ action: 'place', items: ['素材/道具-信件.png'], width: 220 }] })
  assert.ok(small.ok, JSON.stringify(small))
  for (let i = 0; out && i < 5; i++) { await wait(130); writeFileSync(join(out, 'size-' + i + '.png'), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) }
  await wait(1500)
  const trail = await run('clearInterval(window.track), window.trail'), steps = trail.slice(1).map((p, i) => p && trail[i] ? Math.hypot(p[0] - trail[i][0], p[1] - trail[i][1]) : 0) // It comes and goes in between.
  assert.ok(steps.filter(s => s > .5).length > 60, 'the cursor is on its way for a while: ' + steps.filter(s => s > .5).length)
  assert.ok(Math.max(...steps) < 90, 'and never jumps: ' + Math.max(...steps))
  assert.ok((await use('a', 'canvas_edit', { steps: [{ action: 'undo' }] })).ok)
  await wait(1500)

  // A cursor is where something happens, while it happens. It is sampled here from the outside, as a person would see it.
  const watchCursor = `(() => { const c = [...document.querySelectorAll('.agent-cursor')].find(c => c.innerText.includes('甲')), s = c && getComputedStyle(c), m = c && /translate\\(([-\\d.]+)px, ?([-\\d.]+)px/.exec(c.style.transform)
    return { on: !!c && s.visibility === 'visible' && +s.opacity > .2, x: m ? +m[1] : 0, y: m ? +m[2] : 0, text: c?.querySelector('span')?.innerText ?? '', ring: (f => { const b = f && +getComputedStyle(f).opacity > .2 && f.getBoundingClientRect(); return b && b.width ? [b.x, b.y, b.width, b.height] : null })(document.querySelector('.agent-focus[data-on]')) } })()`
  const sample = async ms => { const seen = [], from = Date.now(); while (Date.now() - from < ms) { seen.push({ t: Date.now() - from, ...await run(watchCursor) }); await wait(40) } return seen }
  const edit = (id, status, path) => ask('a', { item: { method: status === 'inProgress' ? 'item/started' : 'item/completed', value: { type: 'fileChange', id, status, changes: [{ path, diff: '' }] } } })
  await until(async () => !(await run(watchCursor)).on, 'the cursor goes once its work is done')

  // A new file: the cursor goes to it as it lands, says so, and leaves while the agent thinks on.
  const note = join(root, '素材', '人物小传.md')
  await edit('n1', 'inProgress', note)
  const watching = sample(7000)
  const snap = async name => { if (out) writeFileSync(join(out, name + '.png'), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) }
  await wait(700); await snap('new-1-folder'); writeFileSync(note, '# 人物小传'); await edit('n1', 'completed', note)
  await wait(1300); await snap('new-2-file')
  const samples = await watching
  const visible = samples.filter(s => s.on), last = visible.at(-1)
  console.log('new file: visible', visible.length ? visible[0].t + '–' + last.t + ' ms' : 'never', [...new Set(visible.map(s => s.text))])
  assert.ok(visible.length && last.t < 5000, 'it does not stay behind: ' + last?.t)
  assert.ok(visible.some(s => s.text === '新建') && visible.some(s => s.ring), 'it says and shows what is new')
  const jump = Math.max(...visible.slice(1).map((s, i) => s.t - visible[i].t < 150 ? Math.hypot(s.x - visible[i].x, s.y - visible[i].y) : 0))
  assert.ok(jump < 160, 'it glides from the folder to the file: ' + jump)
  const { picture: found } = await use('a', 'canvas_look', {}), spot = found.pixels.find(([path]) => path === '素材/人物小传.md'), unit = stage.w / found.size[0]
  assert.ok(spot, 'the new file is on the canvas')
  assert.ok(last.x > spot[1] * unit - 8 && last.x < (spot[1] + spot[3]) * unit + 8 && last.y > spot[2] * unit - 8 && last.y < (spot[2] + spot[4]) * unit + 8, 'it ended on the file: ' + [last.x, last.y] + ' in ' + spot.slice(1).map(n => n * unit))
  const around = (ring, [, x, y, w, h], label) => assert.ok(ring && [stage.x + x * unit, stage.y + y * unit, w * unit, h * unit].every((n, i) => Math.abs(ring[i] + (i < 2 ? 5 : -10) - n) < 6), label + ': ' + ring + ' for ' + [stage.x + x * unit, stage.y + y * unit, w * unit, h * unit])
  around(visible.findLast(s => s.ring).ring, spot, 'the ring is around the new file alone')
  await until(async () => !(await run(watchCursor)).on, 'gone after looking')

  // One that was there is not new, and after a rename the ring is around the file, not all of its folder.
  await edit('n2', 'inProgress', note); await wait(700)
  assert.equal((await run(watchCursor)).text, '修改')
  // Behind a list or a preview the canvas is hidden, and so is whoever works on it.
  assert.deepEqual(await run(`(c => { const s = document.querySelector('.canvas-surface'), was = s.style.visibility, at = () => getComputedStyle(c).visibility, before = at(); s.style.visibility = 'hidden'; const behind = at(); s.style.visibility = was; return [before, behind] })(${cursor('甲')})`), ['visible', 'hidden'])
  await edit('n2', 'completed', note)
  assert.ok((await use('a', 'canvas_edit', { steps: [{ action: 'rename', path: '素材/人物小传.md', name: '小传.md' }] })).ok)
  await wait(1100)
  const renamed = await run(watchCursor), now2 = await use('a', 'canvas_look', {})
  around(renamed.ring, now2.picture.pixels.find(([path]) => path === '素材/小传.md'), 'the ring after a rename')
  await until(async () => !(await run(watchCursor)).on, 'gone once more')

  // Nothing on the canvas to point at: no cursor, least of all in the middle of it.
  await edit('h1', 'inProgress', join(root, '.notes', 'plan.md')); await edit('h1', 'completed', join(root, '.notes', 'plan.md'))
  await edit('h2', 'inProgress', join(tmp, 'elsewhere.md')); await edit('h2', 'completed', join(tmp, 'elsewhere.md'))
  assert.ok((await sample(1500)).every(s => !s.on), 'nothing is pointed at that is not there')
  rmSync(join(root, '素材', '小传.md'))

  // A second conversation works at the same time, once on the canvas and once straight on the disk.
  const second = await start('写分镜 乙')
  await until(() => existsSync(join(tmp, 'prompt-b')), 'second prompt')
  const [left, right] = await Promise.all([
    use('a', 'canvas_edit', { steps: [{ action: 'place', items: ['素材/道具-罗盘.png'], beside: '素材/道具-信件.png', side: 'right' }] }),
    use('b', 'canvas_edit', { steps: [{ action: 'place', items: ['分镜.csv'], beside: '素材', side: 'below' }] }),
  ])
  assert.ok(left.ok && right.ok, JSON.stringify([left, right]))
  await until(cursor('甲') + ' && ' + cursor('乙'), 'two cursors')
  assert.notEqual(await run(cursor('甲') + ".style.getPropertyValue('--cursor')"), await run(cursor('乙') + ".style.getPropertyValue('--cursor')"))
  const position = name => run(`(b=>[b.left,b.top])(${cursor(name)}.getBoundingClientRect())`)
  await wait(700)
  const was = await position('乙')
  await ask('b', { item: { method: 'item/started', value: { type: 'fileChange', id: 'f1', status: 'inProgress', changes: [{ path: join(root, '说明.md'), diff: '' }] } } })
  writeFileSync(join(root, '说明.md'), '# 海岛日记\n\n七个镜头。')
  writeFileSync(join(root, '新镜头.md'), '# 新镜头')
  await until(cursor('乙') + ".innerText.includes('修改')", 'cursor says what it does')
  await wait(900)
  const is = await position('乙')
  assert.ok(Math.hypot(is[0] - was[0], is[1] - was[1]) > 15, 'the cursor went to the file: ' + was + ' → ' + is)
  assert.ok(is[0] > stage.x && is[0] < stage.x + stage.w && is[1] > stage.y && is[1] < stage.y + stage.h)
  await shot('2-two-agents')
  const fresh = await use('b', 'canvas_look', { path: '.' })
  assert.ok(fresh.items.some(i => i.name === '新镜头.md'), 'files written to the disk are on the canvas by themselves')
  assert.equal(fresh.otherAgents[0].name, '整理素材 甲')

  // Sorting into folders for real, and the user takes it back in the window.
  // The pictures stay on the screen while their files move into the new folder.
  await wait(1200)
  const { picture: face } = await use('a', 'canvas_look', {})
  const spots = face.pixels.filter(([path]) => /人物-/.test(path)).map(([, x, y, w, h]) => [(x + w * .5) / face.size[0], (y + h * .3) / face.size[1]])
  const area = { x: Math.round(stage.x), y: Math.round(stage.y), width: Math.round(stage.w), height: Math.round(stage.h) }
  const look = async () => { const image = await web.capturePage(area, { stayHidden: true }), { width, height } = image.getSize(), pixels = image.toBitmap(), scale = Math.round(Math.sqrt(pixels.length / 4 / width / height)), row = width * scale
    return spots.map(([x, y]) => { const i = (Math.round(y * height * scale) * row + Math.round(x * row)) * 4; return [pixels[i], pixels[i + 1], pixels[i + 2]] }) }
  assert.equal(spots.length, 3)
  const still = await look(), jumps = []
  let grouping = true
  const watch = (async () => { while (grouping) for (const [i, now] of (await look()).entries()) jumps.push(Math.max(...now.map((c, j) => Math.abs(c - still[i][j])))) })()
  const packed = await use('a', 'canvas_edit', { steps: [{ action: 'group', items: ['素材/人物-阿宁.png', '素材/人物-船长.png', '素材/人物-老猫.png'], name: '人物' }] })
  assert.ok(packed.ok, JSON.stringify(packed))
  await wait(900); grouping = false; await watch
  assert.ok(jumps.length > 20 && Math.max(...jumps) < 40, 'pictures never blink while they are grouped: ' + Math.max(...jumps) + ' of ' + jumps.length)
  await shot('grouped')
  await until("document.querySelector('.toast')?.innerText.includes('人物')", 'notice of the group')
  assert.ok((await use('a', 'canvas_edit', { steps: [{ action: 'undo' }] })).ok)
  await until("!document.querySelector('.toast')?.innerText.includes('人物')", 'no offer to undo what is undone')
  await wait(1500)
  const sorted = await use('a', 'canvas_edit', { steps: [
    { action: 'group', items: ['素材/人物-阿宁.png', '素材/人物-船长.png', '素材/人物-老猫.png'], name: '人物' },
    { action: 'arrange', path: '素材/人物' }, { action: 'arrange', path: '素材' }] })
  assert.ok(sorted.ok, JSON.stringify(sorted))
  assert.equal(readdirSync(join(root, '素材', '人物')).filter(n => n.endsWith('.png')).length, 3)
  picture(await use('a', 'canvas_look', { path: '素材' }), 'agent-sorted')
  await shot('3-sorted')
  await until("document.querySelector('.toast')?.innerText.includes('人物') && [...document.querySelectorAll('.toast button')].some(b => b.innerText === '撤销')", 'undo button')
  const placed = layout('素材')['道具-罗盘.png']
  await run("[...document.querySelectorAll('.toast button')].find(b => b.innerText === '撤销').click()")
  await until(() => !existsSync(join(root, '素材', '人物')), 'folder gone')
  await until("document.querySelector('.toast')?.innerText.includes('撤销了')", 'undone')
  assert.ok(placed && Object.keys(layout('素材')).length >= 8)
  // The agent hears about it instead of carrying on as if nothing had happened.
  const told = await use('a', 'canvas_look', { path: '素材', picture: false })
  assert.ok(told.changedByOthers.some(c => c.by === '用户' && /撤销/.test(c.did)), JSON.stringify(told.changedByOthers))
  assert.equal(told.image, undefined)

  await ask('a', { end: true })
  await until('!' + cursor('甲'), 'cursor leaves with its agent')
  assert.ok((await use('b', 'canvas_look', { path: '素材', picture: false })).ok)
  await until(cursor('乙'), 'the other one still comes when it does something')
  // A click on the name opens that conversation.
  await run(cursor('乙') + ".querySelector('button').click()")
  await until("document.querySelector('.agent-panel-heading')?.innerText.includes('写分镜 乙')", 'conversation opens')
  await until("document.querySelector('.agent-messages').innerText.includes('整理画布')", 'the step has its own row')
  await until("document.querySelector('.tool-steps .shot img')?.naturalWidth > 40", 'the picture is in the conversation')
  await shot('4-conversation')

  // The user dissolves a folder by hand and takes it back, while an agent rearranges the same folder in between.
  const now = await use('b', 'canvas_look', {}), scale = stage.w / now.picture.size[0]
  const [, fx, fy] = now.picture.pixels.find(([path]) => path === '素材')
  const x = Math.round(stage.x + fx * scale + 30), y = Math.round(stage.y + fy * scale - 14)
  const press = (keyCode, modifiers) => { for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode, modifiers }) }
  web.focus()
  await until(async () => {
    web.sendInputEvent({ type: 'mouseMove', x, y })
    for (const type of ['mouseDown', 'mouseUp']) web.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
    await wait(500)
    return (await use('b', 'canvas_look', { path: '.', picture: false })).user.selected.includes('素材')
  }, 'the agent knows what the user selected')
  const mod = process.platform === 'darwin' ? 'meta' : 'control'
  press('G', [mod, 'shift'])
  await until(() => existsSync(join(root, '道具-罗盘.png')) && !existsSync(join(root, '素材')), 'dissolved by hand')
  const heard = await use('b', 'canvas_edit', { steps: [{ action: 'place', items: ['新镜头.md'], x: 5, y: 1200 }] })
  assert.ok(heard.ok, JSON.stringify(heard))
  await wait(600)
  press('Z', [mod])
  await until(() => existsSync(join(root, '素材', '道具-罗盘.png')), 'taken back by hand')
  await until(() => layout('')['新镜头.md']?.y === 1200 && layout('')['素材'], 'the agent\'s change stays')
  await ask('b', { end: true })
  await until("!document.querySelector('.agent-cursor')", 'no cursors left')
  assert.ok(before && second)
  console.log('PASS pictures while hidden, arranging, two cursors, disk edits, sorting, undo and news')
}
const fail = error => { console.error('At ' + step + '\n', error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 120000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript("localStorage.setItem('agent-provider','\"codex\"')")
      await test(win)
      app.exit(0)
    } catch (error) { fail(error) }
  })
})
require('../out/main/index.js')
