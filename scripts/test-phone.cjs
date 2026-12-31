// npm run build && node_modules/.bin/electron scripts/test-phone.cjs
// A phone on the local network: pairing, what it may and may not do, conversations, canvas, files, tables and going away again.
// The phone is a second window with an iPhone's size, touch and name, and it only knows the address from the QR code. Needs ffmpeg.
const { app, session, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } = require('node:fs')
const { request } = require('node:http')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-phone-')))
const profile = join(tmp, 'profile'), root = join(tmp, '海岛日记'), other = join(tmp, '灯塔短片')
mkdirSync(profile); mkdirSync(join(root, '素材'), { recursive: true }); mkdirSync(other)
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
process.env.PATH = tmp + delimiter + process.env.PATH + ':/opt/homebrew/bin:/usr/local/bin'
// Stands in for the model and writes its reply slowly, a few letters at a time, until the test lets it finish.
writeFileSync(join(tmp, 'claude'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.311 (test)'); process.exit(0) }
const fs = require('node:fs'), send = data => console.log(JSON.stringify(data)), session_id = 'dcbbbf5b-4b1f-41a8-8c22-5c0e20e3c3f0'
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const data = JSON.parse(line)
  if (data.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: data.request_id, response: data.request.subtype !== 'get_context_usage' ? {} : { totalTokens: 124000, maxTokens: 400000, isAutoCompactEnabled: true, autoCompactThreshold: 367000,
    categories: [{ id: 'system_tools', tokens: 21000, kind: 'used' }, { id: 'skills', tokens: 6000, kind: 'used' }, { id: 'memory_files', tokens: 3000, kind: 'used' }, { id: 'messages', tokens: 94000, kind: 'used' }],
    messageBreakdown: { toolCallTokens: 2000, toolResultTokens: 61000, toolCallsByType: [{ name: 'Read', callTokens: 1000, resultTokens: 43000 }, { name: 'Bash', callTokens: 1000, resultTokens: 18000 }] } } } })
  if (data.type !== 'user') return
  send({ type: 'system', subtype: 'init', session_id })
  send({ type: 'stream_event', session_id, event: { type: 'message_start', message: { id: 'm1' } } })
  let text = '', n = 0
  const timer = setInterval(() => {
    const more = '第' + ++n + '句。'; text += more
    send({ type: 'stream_event', session_id, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: more } } })
    if (!fs.existsSync(${JSON.stringify(join(tmp, 'finish'))})) return
    clearInterval(timer)
    send({ type: 'assistant', session_id, message: { id: 'm1', content: [{ type: 'text', text: text + '写完了' }] } })
    send({ type: 'result', session_id, subtype: 'success', is_error: false, result: text, queued_turn_count: 0 })
    send({ type: 'system', subtype: 'status', status: 'idle', session_id })
  }, 60)
})
`, { mode: 0o700 })
const picture = (path, a, b) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=1280x720:c0=${a}:c1=${b}:n=2:seed=4`, '-frames:v', '1', path])
picture(join(root, '灯塔.png'), '#20435e', '#f0c48a'); picture(join(root, '素材', '海岸.png'), '#5d8a78', '#d8c48a'); picture(join(tmp, 'IMG_0001.png'), '#8a5a3c', '#f0c48a')
writeFileSync(join(root, '分镜.csv'), '镜号,画面,状态\n01,海边,待拍\n02,灯塔,已拍\n')
writeFileSync(join(other, '说明.md'), '# 灯塔')
writeFileSync(join(tmp, 'outside.txt'), 'private')
let at = Date.now() - 1e6
const message = (role, text) => ({ id: randomUUID(), role, text, at: at++ })
const toolStep = (title, state = 'completed') => ({ ...message('tool', ''), title, state, endedAt: at + 78000 })
const chat = (title, cwd, updatedAt, ...messages) => ({ id: randomUUID(), title, provider: 'codex', projectRoot: cwd, cwd, createdAt: 1, updatedAt, status: 'idle', activity: '', messages, requests: [], changes: [] })
writeFileSync(join(profile, 'agent-sessions.json'), JSON.stringify({ version: 1, sessions: [
  chat('海岛日记的分镜', root, 3000, message('user', '帮我把分镜排一下'),
    toolStep('mcp__storyboard_service__read_storyboard'), toolStep('mcp__storyboard_service__arrange_storyboard_shots', 'failed'), toolStep('mcp__storyboard_service__check_storyboard'), message('assistant', '已经排好，一共两个镜头，先拍海边。')),
  chat('灯塔短片的开头', other, 2000, message('user', '开头怎么拍'), message('assistant', '从灯塔亮起的那一刻开始。')),
] }))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
require('./own-plugins.cjs').install(tmp, profile, ['table'])
const agent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1'

let step = 'start', phone
async function test(win) {
  const desk = code => win.webContents.executeJavaScript(code)
  const until = async (check, label) => {
    step = label
    for (let n = 0; n < 200; n++) { if (await Promise.resolve(check()).catch(() => false)) return; await wait(50) }
    throw Error('Timeout: ' + label + '\nphone: ' + await phone?.webContents.executeJavaScript('document.body.innerText.slice(0,700)').catch(() => ''))
  }
  const save = async (web, name) => { if (process.env.BOHU_TEST_SHOT) { await wait(500); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  await until(() => desk("!!document.querySelector('.open-settings')"), 'client')

  // Off to begin with, and the switch is where it says.
  assert.equal((await desk('window.desktop.phone.status()')).on, false)
  await desk("document.querySelector('.open-settings').click()")
  await until(() => desk("[...document.querySelectorAll('.pref-shell nav button')].some(b=>b.innerText.trim()==='手机访问')"), 'settings')
  await desk("[...document.querySelectorAll('.pref-shell nav button')].find(b=>b.innerText.trim()==='手机访问').click()")
  await until(() => desk("!!document.querySelector('.pref-shell section input[role=switch]')"), 'switch')
  await desk("document.querySelector('.pref-shell section input[role=switch]').click()")
  await until(() => desk("!!document.querySelector('.phone-code')"), 'code')
  await save(win.webContents, 'desk-1-code')
  const status = await desk('window.desktop.phone.status()'), base = status.address
  assert.match(status.link, /^http:\/\/(10|172|192)\.[\d.]+:\d+\/#pair=[a-f0-9]{32}$/)
  const ask = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, fail) => {
    const req = request(base + path, { method, headers }, res => { const parts = []; res.on('data', d => parts.push(d)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString() })) })
    req.on('error', fail); req.end(body)
  })
  // Without a pass there is a page that says how to get one, and nothing else.
  const front = await ask('/')
  assert.equal(front.status, 200); assert.doesNotMatch(front.text, /海岛|assets\//); assert.match(front.headers['content-security-policy'], /default-src 'none'/)
  for (const path of ['/api/session', '/api/events?client=' + randomUUID(), '/web.html', '/api/asset/local/' + encodeURIComponent(join(root, '灯塔.png'))]) assert.equal((await ask(path)).status, 401, path)
  assert.equal((await ask('/', { headers: { host: 'evil.test' } })).status, 403)
  const post = (path, value, headers = {}) => ask(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(value) })
  assert.equal((await post('/api/pair', { code: 'f'.repeat(32) })).status, 403)
  assert.equal((await post('/api/pair', { code: status.link.split('=')[1] }, { origin: 'http://evil.test' })).status, 403)

  // Scan, see the same number on both, allow.
  phone = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { partition: 'phone', backgroundThrottling: false } })
  const web = phone.webContents, run = code => web.executeJavaScript(code), refused = []
  web.on('console-message', e => { if (/Error|refused/i.test(e.message)) refused.push(e.message.slice(0, 200)) })
  session.fromPartition('phone').webRequest.onCompleted({ urls: ['http://*/api/call/*'] }, d => { if (d.statusCode >= 400) refused.push(d.statusCode + ' ' + decodeURIComponent(d.url.split('/call/')[1])) })
  web.setUserAgent(agent)
  await web.loadURL('about:blank'); web.debugger.attach('1.3')
  await web.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await web.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  const shot = name => save(web, name)
  const touch = (type, points) => web.debugger.sendCommand('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) })
  const tap = async (x, y, times = 1) => { for (let n = 0; n < times; n++) { await touch('touchStart', [[x, y]]); await wait(30); await touch('touchEnd', []); await wait(70) } await wait(150) }
  const press = async selector => {
    await until(() => run(`!!(${selector})`), selector)
    const [x, y] = await run(`(b=>[b.left+b.width/2,b.top+b.height/2])((${selector}).getBoundingClientRect())`)
    await tap(x, y)
  }
  const button = text => `[...document.querySelectorAll('button,[role=menuitem]')].find(b=>b.offsetParent!==null&&b.innerText.trim()===${JSON.stringify(text)})`
  const fits = async name => assert.ok(await run('document.documentElement.scrollWidth<=innerWidth+1 && document.scrollingElement.scrollHeight<=innerHeight+1'), name + ' fits the screen')
  await web.loadURL(status.link)
  await until(() => run("/^\\d{4}$/.test(document.getElementById('n')?.textContent)"), 'number on the phone')
  assert.equal(await run('location.href'), base + '/', 'the code is gone from the address')
  await shot('phone-1-wait')
  await until(() => desk("!!document.querySelector('.phone-request output')"), 'question on the computer')
  assert.equal(await run("document.getElementById('n').textContent"), await desk("document.querySelector('.phone-request output').textContent"))
  assert.match(await desk("document.querySelector('.phone-request h2').innerText"), /iPhone/)
  await save(win.webContents, 'desk-2-question')
  assert.notEqual((await desk('window.desktop.phone.status()')).link, status.link, 'a code works once')
  await desk("document.querySelector('.phone-request .primary').click()")

  // The conversations that are already there come first, of every project.
  await until(() => run("document.querySelectorAll('.wb-session').length===2"), 'conversations')
  assert.equal(await run('window.desktop.shell'), 'phone'); assert.equal(await run('isSecureContext'), false)
  await wait(800); await shot('phone-2-chats'); await fits('conversation list')
  await press("[...document.querySelectorAll('.wb-session')].find(b=>b.innerText.includes('海岛日记的分镜'))")
  await until(() => run("/先拍海边/.test(document.querySelector('.agent-messages')?.innerText)"), 'conversation')
  await shot('phone-3-chat'); await fits('conversation')
  // A long row of steps is cut short. It does not widen the conversation, folded or open.
  const narrow = async name => assert.ok(await run("(e=>e.scrollWidth<=e.clientWidth)(document.querySelector('.agent-messages'))"), name + ' does not scroll sideways')
  await until(() => run("!!document.querySelector('.agent-messages .step-group')"), 'steps'); await narrow('conversation')
  await run("document.querySelector('.agent-messages .step-group').click()"); await until(() => run("document.querySelectorAll('.tool-children .tool-detail').length===3"), 'open steps'); await narrow('open steps')
  await run("document.querySelector('.agent-messages .step-group').click()")
  assert.ok(await run("!!document.querySelector('#agent-prompt')?.offsetParent"))
  assert.equal(await run("window.desktop.agent.snapshot().then(s=>s.sessions.filter(x=>x.messages.length).length)"), 1, 'only the opened conversation was read')
  // Another project's conversation can be read without touching the computer. Going on opens it there too.
  assert.ok(await run("!document.querySelector('.phone-tabs')"), 'a conversation is a page of its own')
  await wait(400); await press("document.querySelector('.agent-panel-heading .phone-back')")
  await until(() => run("!!document.querySelector('.phone-tabs') && document.querySelectorAll('.wb-session').length===2 && !document.documentElement.dataset.turn"), 'back at the list')
  await press("[...document.querySelectorAll('.wb-session')].find(b=>b.innerText.includes('灯塔短片的开头'))")
  await until(() => run("/亮起的那一刻/.test(document.querySelector('.agent-messages')?.innerText) && !!document.querySelector('.agent-foreign')"), 'conversation of another project')
  assert.equal((await desk('window.desktop.root()')).path, root)
  await shot('phone-4-foreign')
  await until(() => run("!document.documentElement.dataset.turn"), 'the page has slid in')
  await press("document.querySelector('.agent-foreign button')")
  await until(() => run("!document.querySelector('.agent-foreign') && !!document.querySelector('#agent-prompt')?.offsetParent && /亮起的那一刻/.test(document.querySelector('.agent-messages')?.innerText)"), 'going on')
  await until(() => desk("document.querySelector('#crumbs .current, #directory-bar .current')?.innerText.includes('灯塔短片')"), 'the computer follows')
  await desk(`(async()=>{await window.desktop.setRoot(${JSON.stringify(root)});location.reload()})()`)
  await until(() => run("window.desktop.root().then(r=>r.name==='海岛日记')"), 'and the phone follows the computer')
  await until(() => run("document.querySelector('#directory-bar .current')?.textContent.includes('海岛日记')"), 'phone shows it')

  // Several phones on the same conversation, one of them coming in while the reply is being written.
  const second = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { partition: 'phone-2', backgroundThrottling: false } }), run2 = code => second.webContents.executeJavaScript(code)
  second.webContents.setUserAgent(agent.replace('iPhone;', 'Linux; Android 16; Pixel 9;').replace('iPhone OS', 'x'))
  await second.loadURL((await desk('window.desktop.phone.status()')).link)
  await until(() => desk("/Pixel 9|Android|iPhone/.test(document.querySelector('.phone-request h2')?.innerText)"), 'the second phone asks')
  await desk("document.querySelector('.phone-request .primary').click()")
  await until(() => run2("!!window.desktop && window.desktop.phone && document.querySelectorAll('.wb-session').length===2"), 'the second phone is in')
  assert.equal((await desk('window.desktop.phone.status()')).devices.length, 2)
  const live = await run(`window.desktop.agent.create('claude',${JSON.stringify(root)}).then(s=>s.id)`)
  await run(`window.desktop.agent.setApprovalMode('${live}','session')`)
  const follow = (go, id) => go(`(async()=>{window.__last={};window.desktop.agent.onEvent(e=>{if(e.session.id==='${id}')window.__last={text:e.session.messages.at(-1)?.text??'',status:e.session.status,mode:e.approvalMode}});await window.desktop.agent.open('${id}')})()`)
  await follow(run, live)
  await run(`window.desktop.agent.send({sessionId:'${live}',text:'写一段',references:[]}).then(()=>0)`)
  await until(() => run("/第3句/.test(window.__last.text)"), 'the reply grows on the phone that asked')
  await follow(run2, live)
  assert.match(await run2('window.__last.text'), /第1句。第2句。第3句/); assert.equal(await run2('window.__last.mode'), 'session', 'shown as it really is')
  const reached = Number(/第(\d+)句。$/.exec(await run2('window.__last.text'))[1])
  for (const go of [run, run2]) await until(() => go(`window.__last.text.includes('第${reached + 5}句')`), 'both go on')
  writeFileSync(join(tmp, 'finish'), '')
  for (const go of [run, run2]) await until(() => go("/写完了$/.test(window.__last.text)&&window.__last.status!=='running'"), 'both see the end')
  assert.equal(await run('window.__last.text'), await run2('window.__last.text'))

  // The stand-in tells how full its context is. On a phone the details are a sheet.
  await press("document.querySelector('.agent-panel-heading .phone-back')"); await until(() => run("!document.documentElement.dataset.turn && [...document.querySelectorAll('.wb-session')].some(b=>b.innerText.includes('写一段'))"), 'the new conversation in the list')
  await press("[...document.querySelectorAll('.wb-session')].find(b=>b.innerText.includes('写一段'))")
  await until(() => run("document.querySelector('.context-meter')?.innerText.trim()==='31%'"), 'how full it is'); await wait(400)
  await press("document.querySelector('.context-meter')"); await until(() => run("/工具结果/.test(document.querySelector('.context-card.ui-sheet')?.innerText)"), 'what fills it'); await wait(450); await shot('phone-17-context'); await fits('context')
  await run('history.back()'); await until(() => run("!document.querySelector('.context-card') && !!document.querySelector('.agent-panel-heading .phone-back')"), 'sheet closed'); await wait(300)
  await press("document.querySelector('.agent-panel-heading .phone-back')"); await until(() => run("!!document.querySelector('.phone-tabs') && !document.documentElement.dataset.turn"), 'list'); await wait(200)
  await press("[...document.querySelectorAll('.wb-session')].find(b=>b.innerText.includes('海岛日记的分镜'))"); await until(() => run("/先拍海边/.test(document.querySelector('.agent-messages')?.innerText)&&!document.documentElement.dataset.turn"), 'the first one again')

  // What is being written on the computer is kept before a phone opens another project. Something half done keeps it open.
  await until(() => desk("!!document.querySelector('#stage canvas, canvas#stage')"), 'canvas on the computer'); await wait(800)
  const spot = await desk("(b=>[Math.round(b.right-60),Math.round(b.top+130)])((document.querySelector('canvas#stage')??document.querySelector('#stage')).getBoundingClientRect())")
  for (const clickCount of [1, 2]) for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: spot[0], y: spot[1], button: 'left', clickCount })
  await until(() => desk("!!document.querySelector('.canvas-menu [data-command=\"add:image\"]')"), 'adding on the computer')
  await desk("document.querySelector('.canvas-menu [data-command=\"add:image\"]').click()")
  await until(() => desk("!!document.querySelector('.seed-composer .cm-content')"), 'prompt on the computer'); await desk("document.querySelector('.seed-composer .cm-content').focus()"); win.focus()
  await win.webContents.insertText('写到一半的灯塔'); await until(() => desk("/写到一半/.test(document.querySelector('.seed-composer .cm-content').innerText)"), 'written')
  assert.equal(await run2(`window.desktop.setRoot(${JSON.stringify(other)}).then(r=>r.name)`), '灯塔短片')
  assert.ok(readdirSync(root).includes('写到一半的灯塔.seed.json'), 'kept before the project changed')
  await until(() => desk("document.querySelector('#directory-bar .current')?.innerText.includes('灯塔短片')"), 'the computer follows again')
  await desk(`(async()=>{await window.desktop.setRoot(${JSON.stringify(root)});location.reload()})()`)
  await until(() => run("document.querySelector('#directory-bar .current')?.textContent.includes('海岛日记')"), 'back in the project')
  await until(() => desk("!!document.querySelector('.open-settings')"), 'client again')

  // The canvas: tap, pan over a picture without moving it, pinch, hold for the menu, double-tap to add.
  const canvas = "[...document.querySelectorAll('.agent-heading-actions button')].find(b=>b.getAttribute('aria-label')==='画布')"
  await press(canvas)
  await until(() => run("!!document.querySelector('.canvas-dock')?.offsetParent"), 'canvas')
  await wait(1200); await shot('phone-5-canvas'); await fits('canvas')
  const layout = () => existsSync(join(root, '.canvas', 'layout.json')) ? readFileSync(join(root, '.canvas', 'layout.json'), 'utf8') : ''
  const before = layout(), zoom = () => run("document.querySelector('.canvas-dock').textContent.match(/(\\d+)%/)[1]").then(Number)
  await touch('touchStart', [[195, 400]]); for (let i = 1; i <= 10; i++) { await touch('touchMove', [[195 + i * 6, 400 + i * 4]]); await wait(16) } await touch('touchEnd', []); await wait(700)
  assert.equal(layout(), before, 'panning moves the view, not the files')
  const start = await zoom()
  await touch('touchStart', [[150, 400], [240, 400]]); for (let i = 1; i <= 10; i++) { await touch('touchMove', [[150 - i * 5, 400], [240 + i * 5, 400]]); await wait(16) } await touch('touchEnd', []); await wait(500)
  assert.ok(await zoom() > start, 'two fingers zoom')
  await press("document.querySelector('.canvas-dock button[aria-label=\"适应全部\"], .canvas-dock button[aria-label=\"总览\"]') ?? [...document.querySelectorAll('.canvas-dock button')].at(-1)"); await wait(800)
  await touch('touchStart', [[60, 700]]); await wait(700)
  await until(() => run("!!document.querySelector('.canvas-menu')"), 'holding opens the menu'); await touch('touchEnd', []); await wait(300)
  assert.ok(await run("!!document.querySelector('.menu-sheet [data-command=mkdir]')"), 'lifting the finger chooses nothing')
  await shot('phone-6-menu')
  await run("document.querySelector('.canvas-menu-layer').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))"); await wait(500)
  await tap(60, 700, 2)
  await until(() => run("!!document.querySelector('.canvas-menu [data-command=\"add:image\"]')"), 'double-tap adds')
  assert.equal(await run("document.querySelector('.canvas-menu button').innerText.trim()"), '从手机上传')
  await press("document.querySelector('.canvas-menu [data-command=\"add:image\"]')")
  await until(() => run("!!document.querySelector('.seed-composer .cm-content')"), 'prompt box')
  await web.insertText('清晨的灯塔'); await wait(500); await shot('phone-7-prompt'); await fits('prompt box')
  assert.ok(await run("[...document.querySelectorAll('input:not([type=file],[type=checkbox],[type=range]),textarea,.cm-scroller')].every(e=>parseFloat(getComputedStyle(e).fontSize)>=16)"), 'iOS would zoom into a field with smaller letters')
  assert.ok(await run("(b=>b.left>=0&&b.right<=innerWidth&&b.bottom<=innerHeight+1&&b.top>=0)(document.querySelector('.seed-composer').getBoundingClientRect())"), 'the prompt box is inside the screen')
  await press("document.querySelector('.seed-composer .seed-cancel')")
  await until(() => readdirSync(root).includes('清晨的灯塔.seed.json'), 'written on the phone, kept on the computer')

  // A photo from the phone lands in the project and shows up on the computer.
  await press("document.querySelector('.add-node')")
  await until(() => run(`!!${button('从手机上传')}`), 'upload in the menu')
  web.debugger.on('message', (_e, method, params) => { if (method === 'Page.fileChooserOpened') void web.debugger.sendCommand('DOM.setFileInputFiles', { files: [join(tmp, 'IMG_0001.png')], backendNodeId: params.backendNodeId }) })
  await web.debugger.sendCommand('Page.enable'); await web.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
  await press(button('从手机上传'))
  await until(() => readdirSync(root).includes('IMG_0001.png'), 'photo arrived')
  assert.deepEqual(readFileSync(join(root, 'IMG_0001.png')), readFileSync(join(tmp, 'IMG_0001.png')))
  assert.ok(!readdirSync(root).some(n => n.startsWith('.receiving')))
  await until(() => desk(`window.desktop.list(${JSON.stringify(root)}).then(l=>l.some(e=>e.name==='IMG_0001.png'))`), 'the computer sees it')
  await until(() => run("/已上传/.test(document.body.innerText)"), 'the phone says so')

  // A table opens in its plugin and is edited; a picture previews.
  await run(`(async()=>{const l=await window.desktop.list(${JSON.stringify(root)});window.__open=l.find(e=>e.name==='分镜.csv')})()`)
  // The system's own way back: from the canvas to the conversation it was opened from, and on to the list.
  await run('history.back()'); await until(() => run("!!document.querySelector('.agent-panel-heading .phone-back')?.offsetParent && !document.documentElement.dataset.turn"), 'back in the conversation')
  await run('history.back()'); await until(() => run("!!document.querySelector('.phone-tabs') && !document.documentElement.dataset.turn"), 'back at the list again')
  await press("document.querySelector('.phone-tabs [data-tab=more]')"); await until(() => run("!!document.querySelector('.phone-more')"), 'more'); await shot('phone-12-more'); await fits('more')
  await press(button('技能中心')); await until(() => run("!!document.querySelector('.skill-page') && !document.querySelector('.phone-tabs')"), 'skills'); await wait(300); await shot('phone-15-skills'); await fits('skills')
  await run('history.back()'); await until(() => run("!!document.querySelector('.phone-more') && !document.querySelector('.skill-page') && !document.documentElement.dataset.turn"), 'back at more')
  await press(button('搜索项目')); await until(() => run("!!document.querySelector('.project-find input')"), 'search'); await wait(300); await shot('phone-16-search'); await fits('search')
  await run('history.back()'); await until(() => run("!document.querySelector('.project-find') && !!document.querySelector('.phone-tabs')"), 'search closed'); await wait(300)
  // Sheets are pulled down with a finger, and only the one on top.
  await press("document.querySelector('.phone-tabs [data-tab=canvas]')"); await wait(400); await press("document.querySelector('.add-node')"); await until(() => run("!!document.querySelector('.menu-sheet')"), 'sheet'); await wait(450)
  const grip = await run("(b=>[b.left+60,b.top+12])(document.querySelector('.sheet-handle').getBoundingClientRect())")
  await touch('touchStart', [grip]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [[grip[0], grip[1] + i * 25]]); await wait(16) } await touch('touchEnd', [])
  await until(() => run("!document.querySelector('.canvas-menu-layer') && !!document.querySelector('.phone-tabs')"), 'pulled away'); await wait(300)
  await press("document.querySelector('.phone-tabs [data-tab=files]')"); await until(() => run("!!document.querySelector('.directory button.directory-entry')"), 'files'); await wait(700); await shot('phone-13-files'); await fits('files')
  // Into a folder and back out of it, then a picture: swiping goes on to the next, the way back closes it.
  await press("document.querySelector('.directory button.directory-entry[title=\"素材\"]')")
  await until(() => run("!!document.querySelector('.directory button.directory-entry[title=\"海岸.png\"]') && !!document.querySelector('.wb-tab-row .phone-back')"), 'in a folder'); await wait(300)
  await run('history.back()'); await until(() => run("!!document.querySelector('.directory button.directory-entry[title=\"灯塔.png\"]')"), 'out of the folder'); await wait(300)
  await press("document.querySelector('.directory button.directory-entry[title=\"灯塔.png\"]')")
  await until(() => run("document.querySelector('.phone-bar h2')?.textContent==='灯塔.png' && document.querySelector('.pv-body img')?.naturalWidth>0 && document.querySelector('.pv-body img').offsetHeight>300"), 'picture'); await wait(300); await shot('phone-14-picture'); await fits('picture')
  await touch('touchStart', [[300, 420]]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [[300 - i * 22, 420]]); await wait(12) } await touch('touchEnd', [])
  await until(() => run("document.querySelector('.phone-bar h2')?.textContent!=='灯塔.png'"), 'the next one')
  await run('history.back()'); await until(() => run("!document.querySelector('.phone-bar') && !!document.querySelector('.directory')"), 'closed by going back'); await wait(300)
  await press("document.querySelector('.view-choice')"); await press(button('列表')); await wait(400)
  await until(() => run("!!document.querySelector('.directory button.directory-entry[title=\"分镜.csv\"]')"), 'list'); await shot('phone-8-list')
  const held = await run("(b=>[b.left+60,b.top+b.height/2])(document.querySelector('.directory button.directory-entry[title=\"分镜.csv\"]').getBoundingClientRect())")
  await touch('touchStart', [held]); await until(() => run("!!document.querySelector('.canvas-menu [data-command=rename]')"), 'holding a file opens its menu'); await touch('touchEnd', []); await wait(200)
  assert.ok(await run("!!document.querySelector('.menu-sheet') && !document.querySelector('.phone-bar')"), 'lifting the finger does not open the file')
  await run("document.querySelector('.canvas-menu-layer').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))"); await wait(300)
  await press("document.querySelector('.directory button.directory-entry[title=\"分镜.csv\"]')")
  const frame = () => web.mainFrame.framesInSubtree.find(f => /\/plugin\//.test(f.url))
  await until(async () => frame() && await frame().executeJavaScript("/海边/.test(document.body.innerText)"), 'table')
  await wait(500); await shot('phone-9-table'); await fits('table')

  await press("document.querySelector('.phone-bar .phone-back')")
  await until(() => run("!document.querySelector('.phone-bar') && !!document.querySelector('.directory')"), 'closed'); await fits('list again')

  // What stays on the computer stays there.
  const call = (channel, ...args) => run(`fetch('/api/call/'+encodeURIComponent(${JSON.stringify(channel)}),{method:'POST',headers:{'content-type':'application/json','x-client':'${randomUUID()}'},body:JSON.stringify(${JSON.stringify(args)})}).then(async r=>[r.status,await r.text()])`)
  for (const channel of ['media:settings', 'account:status', 'account:logout', 'agent:autoApprove', 'runtime:install', 'plugins:enable', 'fs:open', 'fs:reveal', 'fs:trash', 'phone:status', 'phone:enable', 'updates:action', 'browser:run']) assert.ok((await call(channel))[0] >= 400, channel)
  assert.match((await call('fs:setRoot', tmp))[1], /电脑上打开/); assert.match((await call('fs:list', tmp))[1], /根目录/)
  assert.equal(await run(`fetch('/api/asset/local/'+encodeURIComponent(${JSON.stringify(join(tmp, 'outside.txt'))})).then(r=>r.status)`), 403)
  assert.ok(await run(`fetch('/api/upload?'+new URLSearchParams({dir:${JSON.stringify(tmp)},name:'x.txt'}),{method:'POST',body:'x'}).then(r=>r.status)`) >= 400)
  assert.ok(await run(`fetch('/api/upload?'+new URLSearchParams({dir:${JSON.stringify(root)},name:'../x.txt'}),{method:'POST',body:'x'}).then(r=>r.status)`) >= 400)
  assert.ok(!existsSync(join(tmp, 'x.txt')))
  assert.ok(!readFileSync(join(profile, 'phones.json'), 'utf8').includes((await session.fromPartition('phone').cookies.get({ name: 'bohu_phone' }))[0].value), 'only a hash is kept')

  // Off and on again: the phone says what happened and comes back by itself. Removed, it is out at once.
  await desk('window.desktop.phone.enable(false)')
  await until(() => run("!!document.querySelector('.phone-lost')"), 'the phone notices'); await shot('phone-10-lost')
  // The second one is removed while it cannot hear of it. It must not wait for ever.
  await desk("window.desktop.phone.status().then(s=>window.desktop.phone.remove(s.devices.find(d=>d.name!=='iPhone').id))")
  assert.equal((await desk('window.desktop.phone.enable(true)')).address, base, 'the same address')
  await until(() => run2("!!document.getElementById('t') && !document.querySelector('.wb')"), 'the removed phone is told to scan again'); second.destroy()
  await until(() => run("!document.querySelector('.phone-lost') && !!document.querySelector('.wb')"), 'back again')
  await until(() => desk('window.desktop.phone.status().then(s=>s.devices[0].online)'), 'online'); await wait(300)
  await desk("document.querySelector('.open-settings')?.click()"); await until(() => desk("[...document.querySelectorAll('.pref-shell nav button')].length>0"), 'settings again')
  await desk("[...document.querySelectorAll('.pref-shell nav button')].find(b=>b.innerText.trim()==='手机访问').click()"); await wait(500); await save(win.webContents, 'desk-3-devices')
  await desk('window.desktop.phone.status().then(s=>window.desktop.phone.remove(s.devices[0].id))')
  await until(() => run("!!document.getElementById('t') && !document.querySelector('.wb')"), 'removed')
  await shot('phone-11-removed')
  await desk('window.desktop.phone.enable(false)')
  await assert.rejects(ask('/'), /ECONNREFUSED|ECONNRESET/)
  const unexpected = [...new Set(refused)].filter(line => !/[45]\d\d (media|account|agent:autoApprove|runtime:install|plugins:enable|fs:(open|reveal|trash|setRoot|list)|phone|updates|browser)/.test(line) && !/ERR_CONNECTION|Failed to load resource|\[vite\]/.test(line))
  // The table asks for a settings file that need not be there. Nothing else may run into a wall.
  // The stand-in for Claude has no list of models either.
  assert.deepEqual(unexpected.filter(line => !/plugins:call|agent:models/.test(line)), [])
  console.log('PASS pairing, refusals, conversations, other projects, two phones on one reply, unsaved prompt, pages and ways back, sheets, touch, prompt, photo, table, going away and coming back')
}
const fail = async error => { console.error(step, error); if (process.env.BOHU_TEST_SHOT) for (const [name, w] of [['failed-desk', BrowserWindow.getAllWindows().find(w => w !== phone)], ['failed-phone', phone]]) if (w && !w.isDestroyed()) writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await w.webContents.capturePage(undefined, { stayHidden: true })).toPNG()); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 260000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setBounds({ x: 0, y: 0, width: 1400, height: 900 }); win.webContents.setBackgroundThrottling(false)
  win.webContents.on('console-message', e => { if (/Error/.test(e.message)) console.log('page:', e.message.slice(0, 300)) })
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require(process.env.BOHU_PAYLOAD || '../out/main/index.js')
