// npm run build && node_modules/.bin/electron scripts/test-agent-too-large.cjs
// A conversation the server refuses for its size: what it says, and going on in a new one. Also what a large picture
// becomes on its way to the model. A stream-json peer stands in for Claude. Needs ffmpeg.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { mkdtempSync, realpathSync, mkdirSync, readFileSync, statSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-large-')))
const profile = join(tmp, 'profile'), root = join(tmp, 'project'), seen = join(tmp, 'seen.json')
mkdirSync(profile); mkdirSync(root)
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide(); app.commandLine.appendSwitch('lang', 'zh-CN')
process.env.PATH = tmp + delimiter + process.env.PATH + ':/opt/homebrew/bin:/usr/local/bin'
// Noise does not compress, so these are as heavy as real pictures.
const picture = (name, size, format) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x806040:s=${size}`, '-vf', `noise=alls=22:allf=t,format=${format}`, '-frames:v', '1', join(root, name)])
picture('夜景.png', '2600x1400', 'rgb24'); picture('小图.png', '200x120', 'rgb24')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x806040:s=1200x800', '-vf', 'noise=alls=40:allf=t,format=rgba,colorchannelmixer=aa=0.5', '-frames:v', '1', join(root, '透明.png')])
let at = 1000
const message = (role, text, references) => ({ id: randomUUID(), role, text, at: at++, ...(references && { references }) })
const refs = ['夜景.png', '小图.png', '透明.png'].map(name => ({ name, path: join(root, name), kind: 'file' }))
writeFileSync(join(profile, 'agent-sessions.json'), JSON.stringify({ version: 1, sessions: [{ id: randomUUID(), title: '快进人生', provider: 'claude', projectRoot: root, cwd: root,
  createdAt: 1000, updatedAt: 1000, status: 'failed', activity: '任务未完成', requests: [], changes: [],
  error: 'unexpected status 413 Payload Too Large: <html>\r\n<head><title>413 Request Entity Too Large</title></head>\r\n<body>nginx</body></html>',
  messages: [message('user', '把这个剧本做成一分钟的短片'), message('assistant', '第二场已经改好，下一步做第三场。'), message('user', '继续完成这个任务', refs)] }] }))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
writeFileSync(join(tmp, 'claude'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.311 (test)'); process.exit(0) }
const send = data => console.log(JSON.stringify(data)), session_id = 'dcbbbf5b-4b1f-41a8-8c22-5c0e20e3c3f0'
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const data = JSON.parse(line)
  if (data.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: data.request_id, response: {} } })
  if (data.type !== 'user') return
  if (data.message.content.some?.(part => part.type === 'image')) require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify(data.message.content))
  send({ type: 'system', subtype: 'init', session_id })
  send({ type: 'assistant', session_id, message: { id: 'answer', content: [{ type: 'text', text: '第三场开始做了' }] } })
  send({ type: 'result', session_id, subtype: 'success', is_error: false, result: 'ok', queued_turn_count: 0 })
  send({ type: 'system', subtype: 'status', status: 'idle', session_id })
})
`, { mode: 0o700 })

async function test(win) {
  const run = code => win.webContents.executeJavaScript(code)
  const until = async (code, label) => {
    for (let n = 0; n < 200; n++) { if (await run('!!(' + code + ')').catch(() => false)) return; await wait(50) }
    throw Error('Timeout: ' + label + '\n' + await run("document.querySelector('.agent-panel')?.innerText.slice(-600)"))
  }
  const shot = async name => { if (process.env.BOHU_TEST_SHOT) { await wait(400); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const go = "[...document.querySelectorAll('.agent-recovery button')].find(b=>b.innerText.trim()==='在新对话中继续')"
  await until(go, 'the way on')
  const text = await run("document.querySelector('.agent-failure').innerText")
  assert.match(text, /对话太大，发不出去了/); assert.doesNotMatch(text, /<html>|413/)
  const shown = "document.querySelectorAll('.agent-messages .agent-message.user').length"
  await wait(400); assert.equal(await run(shown), 2, 'each message is shown once')
  await shot('large-1-refused')
  assert.ok(await run("(e=>e.scrollWidth<=e.clientWidth)(document.querySelector('.agent-messages'))"))
  await run(go + '.click()')
  const prompt = "document.querySelector('#agent-prompt')"
  await until(prompt + ".value.includes('现在要做')", 'the words of the old conversation')
  const draft = await run(prompt + '.value')
  assert.match(draft, /「快进人生」/); assert.match(draft, /把这个剧本做成一分钟的短片/); assert.match(draft, /第二场已经改好/); assert.match(draft, /现在要做：\n继续完成这个任务$/)
  assert.equal(await run("window.desktop.agent.snapshot().then(s=>s.sessions.length)"), 1, 'nothing is sent before the user says so')
  assert.equal(await run(shown), 0, 'nothing of the old conversation stays')
  await shot('large-2-new')
  // Pressed again, it is still written once.
  await run("[...document.querySelectorAll('.wb-session')].find(b=>b.innerText.includes('快进人生')).click()"); await until(go, 'the old conversation'); await run(go + '.click()')
  await until(prompt + ".value.includes('现在要做')", 'the new one again'); assert.equal((await run(prompt + '.value')).split('现在要做').length, 2)
  await until("!document.querySelector('.agent-send').disabled", 'ready')
  await run("document.querySelector('.agent-send').click()")
  await until("/第三场开始做了/.test(document.querySelector('.agent-messages')?.innerText) && !document.querySelector('.agent-send.stop')", 'an answer')
  const sessions = await run("window.desktop.agent.snapshot().then(s=>s.sessions.map(x=>x.status))")
  assert.deepEqual(sessions.sort(), ['completed', 'failed'])

  // What the model was given: the large picture lighter and within its limit, the others as they are.
  const images = JSON.parse(readFileSync(seen)).filter(part => part.type === 'image').map(part => ({ type: part.source.media_type, bytes: Buffer.from(part.source.data, 'base64') }))
  assert.deepEqual(images.map(i => i.type), ['image/jpeg', 'image/png', 'image/png'])
  const { width, height } = require('electron').nativeImage.createFromBuffer(images[0].bytes).getSize()
  assert.deepEqual([width, height], [2048, 1103])
  const before = statSync(refs[0].path).size
  assert.ok(images[0].bytes.length < before / 3, images[0].bytes.length + ' of ' + before)
  for (const n of [1, 2]) assert.ok(images[n].bytes.equals(readFileSync(refs[n].path)), refs[n].name)
  console.log('PASS refused for its size, on in a new conversation, pictures', Math.round(before / 1024) + ' KB -> ' + Math.round(images[0].bytes.length / 1024) + ' KB')
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 60000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setBounds({ x: 0, y: 0, width: 1400, height: 900 }); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
