// npm run web:build && node_modules/.bin/electron scripts/test-web-edition.cjs
// The real local server in plain Node, opened in a plain Chromium window without a preload script.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync, spawn } = require('node:child_process')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-web-')))
const data = join(tmp, 'data'), root = join(tmp, 'project'), port = 18790
for (const dir of [data, root, join(root, '素材')]) mkdirSync(dir)
app.setPath('userData', join(tmp, 'chromium'))
app.dock?.hide()
writeFileSync(join(root, '大纲.md'), '# 大纲')
writeFileSync(join(tmp, 'claude'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.311 (test)'); process.exit(0) }
const fs = require('node:fs')
const send = data => console.log(JSON.stringify(data))
const session_id = 'dcbbbf5b-4b1f-41a8-8c22-5c0e20e3c3f0'
const models = [{ value: 'opus', resolvedModel: 'claude-opus-9', displayName: 'Opus 9' }, { value: 'haiku', resolvedModel: 'claude-haiku-9', displayName: 'Haiku 9' }]
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
 const data = JSON.parse(line)
 if (data.type === 'control_request') return send({ type: 'control_response', response: { subtype: 'success', request_id: data.request_id, response: data.request.subtype === 'initialize' ? { models } : { applied: { model: 'claude-opus-9' } } } })
 if (data.type === 'control_response') {
  fs.writeFileSync('approved.txt', JSON.stringify(data.response.response.behavior))
  send({ type: 'user', session_id, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: fs.readFileSync(${JSON.stringify(join(tmp, 'shot.png'))}).toString('base64') } }] }] } })
  send({ type: 'assistant', session_id, message: { id: 'a', content: [{ type: 'text', text: 'finished in the browser' }] } })
  return send({ type: 'result', session_id, subtype: 'success', is_error: false, result: 'ok', queued_turn_count: 0 })
 }
 if (data.type !== 'user') return
 // Asked for a name for the conversation. Its answer must not take the place of the one under test.
 if (JSON.stringify(data.message.content).includes('用户：')) return send({ type: 'result', session_id: 'ffffbf5b-4b1f-41a8-8c22-5c0e20e3c3f0', subtype: 'success', is_error: false, result: '', queued_turn_count: 0 })
 send({ type: 'system', subtype: 'init', session_id, model: 'claude-opus-9' })
 send({ type: 'assistant', session_id, message: { id: 'u', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'touch x' } }] } })
 send({ type: 'control_request', request_id: 'permission', request: { subtype: 'can_use_tool', tool_name: 'Bash', tool_use_id: 't', input: { command: 'touch x' } } })
})
`, { mode: 0o700 })
let server
const finish = (error) => {
  if (error) console.error(error)
  server?.kill('SIGTERM')
  setTimeout(() => { rmSync(tmp, { recursive: true, force: true }); app.exit(error ? 1 : 0) }, 700)
}
setTimeout(() => finish(Error('Test timed out')), 70000)
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1400, height: 900, webPreferences: { backgroundThrottling: false } })
  const web = win.webContents
  await win.loadURL('data:text/html,<body style="background:teal;color:white;font:40px sans-serif">Captured page')
  writeFileSync(join(tmp, 'shot.png'), (await web.capturePage()).toPNG())
  server = spawn(process.env.NODE || 'node', ['--disable-warning=ExperimentalWarning', join(__dirname, '../dist/web/server.cjs'), '--no-open'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, BOHU_DATA_DIR: data, PORT: String(port), PATH: tmp + delimiter + process.env.PATH }, stdio: ['ignore', 'pipe', 'inherit'] })
  const link = await new Promise((ok, fail) => {
    let text = ''
    server.stdout.on('data', part => { text += part; const url = text.match(/http:\S+key=\w+/); if (url) ok(url[0]) })
    server.on('exit', code => fail(Error('Server exited ' + code)))
  })
  const run = code => web.executeJavaScript(code)
  const until = async code => {
    for (let n = 0; n < 250; n++) { if (await run('!!(' + code + ')').catch(() => false)) return; await wait(50) }
    throw Error('Timeout: ' + code + ' ' + await run('document.body.innerText.slice(0,900)'))
  }
  const type = (selector, text) => run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.focus();Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(text)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
  const enter = selector => run(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`)

  await win.loadURL('http://127.0.0.1:' + port)
  await until("document.body.innerText.includes('链接已失效')")
  await win.loadURL(link)
  assert.ok(!web.getURL().includes('key='))
  await until("document.querySelector('.pathbar input')")
  await run("localStorage.setItem('agent-provider','\"claude\"')")
  await type('.pathbar input', root)
  await wait(300)
  await enter('.pathbar input')
  await until("document.querySelector('.project-open')?.textContent==='project'")
  web.reload()
  await until("document.querySelector('.agent-run-model')?.innerText.trim()==='Opus 9'")

  for (const selector of ['.browser-add', '.wb.mac', '.recording-controls', '.agent-tools .lucide-paperclip']) assert.ok(!await run(`document.querySelector('${selector}')`), selector)
  await run("document.querySelector('.agent-choice').click()")
  await until("[...document.querySelectorAll('.agent-menu button')].some(b=>b.textContent.startsWith('Codex'))")
  await run("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  await until("!document.querySelector('.agent-menu')")

  await type('#agent-prompt', 'run it')
  await wait(60)
  await enter('#agent-prompt')
  await until("document.querySelector('.agent-request .primary')")
  // A closed or reloaded tab must not lose the task or its pending approval.
  web.reload()
  await until("document.querySelector('.agent-request .primary')")
  await run("document.querySelector('.agent-request .primary').click()")
  await until("document.querySelector('.agent-messages').innerText.includes('finished in the browser')")
  assert.equal(readFileSync(join(root, 'approved.txt'), 'utf8'), '"allow"')
  await until("(i=>i?.complete&&i.naturalWidth>40)(document.querySelector('.tool-steps .shot img'))")
  await run("document.querySelector('.tool-steps .shot').click()")
  await until("document.querySelector('.shot-viewer[open]')")
  if (process.env.BOHU_TEST_SHOT) { await wait(400); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'web.png'), (await web.capturePage()).toPNG()) }
  await run("document.querySelector('.shot-viewer header button:last-child').click()")

  // Same saved conversation the client reads.
  await until("!document.querySelector('.agent-send.stop')")
  await wait(700)
  assert.ok(existsSync(join(root, '.canvas', 'sessions')))
  writeFileSync(join(root, 'late.md'), 'x')
  await until("window.desktop.list(" + JSON.stringify(root) + ").then(f=>f.some(e=>e.name==='late.md'))")

  // Plugins run here too. Their page has no origin, so it cannot use this session or read the workbench.
  writeFileSync(join(root, '对白.srt'), '1\n00:00:01,000 --> 00:00:02,000\n浏览器里的字幕\n')
  const menu = async (label) => { await run("document.querySelector('.view-choice').click()"); const item = `[...document.querySelectorAll('.canvas-menu button')].find(b=>b.textContent.trim().startsWith('${label}'))`; await until(item); await run(item + '.click()') }
  await menu(await run("document.documentElement.lang") === 'en' ? 'List' : '列表')
  const file = "document.querySelector('.directory-entry[title=\"对白.srt\"]')"
  await until(file)
  await run(file + ".dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
  let page
  for (let n = 0; n < 200 && !page; n++) {
    await wait(50)
    for (const f of web.mainFrame.framesInSubtree) if (f.url.includes('/plugin/') && !f.url.includes('thumb.html') && await f.executeJavaScript("document.body.innerText.includes('1 句')").catch(() => false)) page = f
  }
  assert.ok(page, 'plugin page')
  const reach = await page.executeJavaScript(`Promise.all(['/api/session','/api/asset/local/x'].map(u=>fetch('http://127.0.0.1:${port}'+u).then(r=>r.status,()=>'blocked'))).then(r=>({r,origin:self.origin}))`)
  assert.deepEqual(reach, { r: ['blocked', 'blocked'], origin: 'null' })
  const address = page.url.split('?')[0]
  const outside = await fetch(address)
  assert.match(outside.headers.get('content-security-policy'), /sandbox allow-scripts[^;]*; frame-ancestors 'self' http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal((await fetch(address, { headers: { Origin: 'https://example.com' } })).status, 403)
  assert.equal((await fetch(address.replace(/plugin\/[a-f0-9]+/, 'plugin/' + '0'.repeat(48)))).status, 404)
  await run("[...document.querySelectorAll('.wb-tab button')].at(-1).click()")
  for (let n = 0; n < 40 && (await fetch(address)).status !== 404; n++) await wait(50)
  assert.equal((await fetch(address)).status, 404, 'the address ends with the tab')

  // The editor needs codecs in workers, so its page comes from a port, and with it an origin, of its own.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:r=30:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-pix_fmt', 'yuv420p', join(root, '素材', '镜头.mp4')], { env: { ...process.env, PATH: process.env.PATH + ':/opt/homebrew/bin:/usr/local/bin' } })
  mkdirSync(join(root, '片子.cut'))
  const folder = "document.querySelector('.directory-entry[title=\"片子.cut\"]')"
  await until(folder)
  await run(folder + ".dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
  let editor
  for (let n = 0; n < 300 && !editor; n++) {
    await wait(50)
    for (const f of web.mainFrame.framesInSubtree) if (f.url.includes('/plugin/') && !f.url.includes('thumb.html') && await f.executeJavaScript('!!globalThis.bohuCut?.ready').catch(() => false)) editor = f
  }
  assert.ok(editor, 'editor page')
  const place = new URL(editor.url)
  assert.ok(place.port !== String(port), 'another port')
  assert.deepEqual(await editor.executeJavaScript(`(async()=>{const can=async f=>{try{await f();return true}catch{return false}};return{origin:self.origin===${JSON.stringify(place.origin)},parent:await can(()=>parent.document.body),
    api:await can(()=>fetch('http://127.0.0.1:${port}/api/session')),image:await new Promise(r=>{const i=new Image();i.onload=()=>r(true);i.onerror=()=>r(false);i.src='http://127.0.0.1:${port}/api/asset/local/'+encodeURIComponent(${JSON.stringify(join(root, '海报.png'))})})}})()`), { origin: true, parent: false, api: false, image: false })
  for (const path of ['/', '/api/session', '/assets/x.js']) assert.equal((await fetch(place.origin + path)).status, 404, path)
  const cut = await editor.executeJavaScript("bohuCut.edit({steps:[{op:'append',source:'素材/镜头.mp4',in:0.5,out:2.5}]}).then(async r=>({...r,film:await bohuCut.export({quality:'low'})}))")
  assert.deepEqual([cut.applied, cut.film.file], [1, '成片/片子.mp4'])
  assert.ok(existsSync(join(root, '片子.cut', '成片', '片子.mp4')) && readFileSync(join(root, '片子.cut', 'project.json'), 'utf8').includes('"items"'))
  if (process.env.BOHU_TEST_SHOT) { await wait(1500); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'web-cut.png'), (await web.capturePage()).toPNG()) }
  const exited = new Promise(ok => server.once('exit', ok))
  server.removeAllListeners('exit'); server.once('exit', code => { console.log('server exit', code) })
  server.kill('SIGINT')
  await Promise.race([new Promise(ok => server.once('exit', ok)), exited, wait(5000)])
  assert.notEqual(server.exitCode, null)
  console.log('PASS key, real folder, hidden entries, menu, approval across reload, picture, plugins, editor, shutdown')
  finish()
}).catch(finish)
