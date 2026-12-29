// npm run build && node_modules/.bin/electron scripts/test-agent-media.cjs
// Generated pictures, clips and recordings inside a saved conversation, and what a long one loads. Needs ffmpeg.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, copyFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-media-')))
const profile = join(tmp, 'profile'), root = join(tmp, '项目 100%')
mkdirSync(profile)
mkdirSync(join(root, '成品'), { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { env: { ...process.env, PATH: process.env.PATH + ':/opt/homebrew/bin:/usr/local/bin' } })
const [W, H] = [3840, 2160]
ffmpeg('-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=1`, '-frames:v', '1', join(tmp, 'a.jpg'))
ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=720x1280:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-pix_fmt', 'yuv420p', join(tmp, 'a.mp4'))
ffmpeg('-f', 'lavfi', '-i', 'sine=d=65', join(tmp, 'a.mp3'))
let at = 1000
const text = (role, body) => ({ id: randomUUID(), role, text: body, at: at++ })
function job(kind, name, more = {}, copy = true) {
  const jobId = randomUUID(), extension = { image: '.jpg', video: '.mp4', audio: '.mp3' }[kind]
  if (copy) copyFileSync(join(tmp, 'a' + extension), join(root, '成品', name + extension))
  const view = { jobId, kind, state: 'succeeded', phase: '完成', outputPath: '成品/' + name + extension, references: [], createdAt: at, updatedAt: at, ...more }
  return { id: 'media-job:' + jobId, role: 'tool', title: '生成', state: view.state === 'succeeded' ? 'completed' : 'running', text: JSON.stringify(view), at: at++ }
}
const going = { state: 'running', phase: '生成中' }
const waiting = () => [job('image', '第一张', { aspectRatio: '16:9' }), job('image', '第二张', { ...going, aspectRatio: '16:9' }, false), job('video', '等待', { ...going, aspectRatio: '9:16' }, false), job('audio', '等待', going, false)]
const session = (title, messages, updatedAt) => ({ id: randomUUID(), title, provider: 'codex', projectRoot: root, cwd: root, createdAt: 1, updatedAt, status: 'idle', activity: '', messages, requests: [], changes: [] })
const small = session('small', [text('user', '画四张图，再做一段视频和音乐'),
  ...[1, 2, 3, 4].map(i => job('image', '湖 ' + i, { aspectRatio: '16:9', model: 'nano-banana-2' })),
  job('video', '镜头', { aspectRatio: '9:16', model: 'seedance-2.6' }), job('audio', '配乐', { model: 'seed-audio-1.5' }),
  text('assistant', '都做好了。'), text('user', '继续'), ...waiting(), text('user', '再来一张竖图'), job('image', '单张', { model: 'nano-banana-2' }),
  text('user', '丢失的'), job('image', '不存在', { aspectRatio: '1:1' }, false), job('video', '也不存在', {}, false)], 3000)
const long = session('long', Array.from({ length: 20 }, (_, i) => [text('user', '第 ' + i + ' 轮'), job('image', 'p' + i, { aspectRatio: '16:9' }), job('video', 'v' + i, { aspectRatio: '16:9' }), job('audio', 's' + i), text('assistant', '完成')]).flat(), 2000)
writeFileSync(join(profile, 'agent-sessions.json'), JSON.stringify({ version: 1, sessions: [small, long] }))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))

async function test(win) {
  const web = win.webContents, run = code => web.executeJavaScript(code)
  const until = async (code, note = code) => {
    for (let n = 0; n < 240; n++) { if (await run('!!(' + code + ')')) return; await wait(50) }
    throw Error('Timeout: ' + note + '\n' + await run("document.querySelector('.agent-messages')?.innerText.slice(-600)"))
  }
  const shot = async name => { if (process.env.BOHU_TEST_SHOT) { await wait(500); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await web.capturePage()).toPNG()) } }
  const open = title => run(`[...document.querySelectorAll('.wb-session')].find(b=>b.textContent.includes(${JSON.stringify(title)})).click()`)
  const top = n => run(`document.querySelector('.agent-messages').scrollTop=${n}`)
  await until("document.querySelectorAll('.wb-session').length===2")
  await open('small')
  await until("document.querySelectorAll('.generation-batch').length===4")
  await top(0)
  const batch = "document.querySelector('.generation-batch')"
  await until(`(l=>l.length===4&&l.every(i=>i.src.startsWith('blob:')&&i.naturalWidth))([...${batch}.querySelectorAll('.shot img')])`, 'thumbnails')
  // macOS renders the 768 px size at twice the density.
  assert.ok(await run(`[...${batch}.querySelectorAll('.shot img')].every(i=>i.naturalWidth<=1536)`), 'the conversation never decodes the originals')
  assert.equal(await run("document.querySelectorAll('.made video').length"), 0)
  assert.ok(await run(`${batch}.innerText.includes('Seedance 2.6')`), 'the model that was used is named')
  await shot('pictures')

  // Full screen reads the original.
  await run(`${batch}.querySelectorAll('.shot')[2].click()`)
  await until(`(i=>i?.complete&&i.naturalWidth===${W})(document.querySelector('.shot-stage img'))`, 'original')
  assert.equal(await run("document.querySelector('.shot-viewer header span').textContent"), '3 / 4')
  await run("document.querySelector('.shot-viewer header button:last-child').click()")

  // A clip shows its cover, and plays in place when asked.
  const clip = batch + ".querySelector('.made-video')"
  await run(clip + ".scrollIntoView({block:'center'})")
  await until(`(i=>i?.complete&&i.naturalWidth)(${clip}.querySelector('img'))`, 'cover')
  const box = `(r=>[Math.round(r.width),Math.round(r.height)])(${clip}.getBoundingClientRect())`
  const before = await run(box)
  assert.deepEqual(before, [158, 280])
  await shot('clip')
  await run(clip + ".querySelector('button').click()")
  await until(`(v=>v&&!v.paused&&v.currentTime>.2)(${clip}.querySelector('video'))`, 'video plays')
  assert.deepEqual(await run(box), before)

  const sound = batch + ".querySelector('.made-audio')"
  await run(sound + ".scrollIntoView({block:'center'})")
  await until(sound + ".querySelector('time').textContent.endsWith('1:05')", 'length')
  await run(sound + ".querySelector('button').click()")
  await until(`(a=>!a.paused&&a.currentTime>.2)(${sound}.querySelector('audio'))`, 'audio plays')
  assert.ok(await run(clip + ".querySelector('video').paused"), 'one result plays at a time')
  await run(`(i=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'60');i.dispatchEvent(new Event('input',{bubbles:true}))})(${sound}.querySelector('input'))`)
  await until(`${sound}.querySelector('audio').currentTime>=60`, 'seek')
  await shot('sound')
  await run(sound + ".querySelector('button').click()")

  // Work in progress holds the shape its result will have.
  const next = "document.querySelectorAll('.generation-batch')[1]"
  assert.deepEqual(await run(`[...${next}.querySelectorAll('.made-pending')].map(e=>e.dataset.kind)`), ['image', 'video', 'audio'])
  assert.deepEqual(await run(`(r=>[Math.round(r.width),Math.round(r.height)])(${next}.querySelector('[data-kind=video].made-pending').getBoundingClientRect())`), before)
  await run(next + ".scrollIntoView({block:'start'})")
  await shot('pending')

  // Missing files say so instead of leaving a blank.
  await top(1e6)
  await until("document.querySelector('.shot-missing')?.textContent==='不存在.jpg'")
  const lost = "[...document.querySelectorAll('.made-video')].at(-1)"
  await run(lost + ".querySelector('button').click()")
  await until(lost + ".querySelector('.made-failed')")
  assert.ok(await run("(e=>e.scrollWidth<=e.clientWidth+1)(document.querySelector('.agent-messages'))"))

  const pid = web.getOSProcessId()
  const memory = () => Math.round(app.getAppMetrics().find(p => p.pid === pid).memory.workingSetSize / 1024)
  const base = memory(), started = Date.now()
  await open('long')
  await until("document.querySelectorAll('.generation-batch').length>0 && document.querySelector('.agent-earlier')")
  const ready = Date.now() - started
  // The conversation opens on its latest part. Bring in the rest to measure the whole of it.
  await until("(document.querySelector('.agent-earlier')?.click(),document.querySelectorAll('.generation-batch').length===20)", 'earlier messages')
  await wait(1200)
  const count = () => run("({pictures:[...document.querySelectorAll('.shot img')].filter(i=>i.src.startsWith('blob:')).length,covers:document.querySelectorAll('.made-video img').length,audio:[...document.querySelectorAll('.made-audio audio')].filter(a=>a.getAttribute('src')).length,players:document.querySelectorAll('.made video').length})")
  const first = await count(), opened = memory()
  assert.ok(first.pictures <= 6 && first.covers <= 6 && first.audio <= 6 && first.players === 0, JSON.stringify(first))
  const height = await run("document.querySelector('.agent-messages').scrollHeight")
  for (let y = 0; y <= height; y += 400) { await top(y); await wait(60) }
  await wait(1500)
  const all = await count(), read = memory()
  assert.ok(all.pictures >= 18, JSON.stringify(all))
  assert.equal(await run("document.querySelector('.agent-messages').scrollHeight"), height, 'results keep their place while loading')
  console.log('long conversation:', JSON.stringify({ results: 60, readyMs: ready, onOpen: first, afterReading: all, rendererMB: { base, opened, read } }))
  console.log('PASS thumbnails, original on demand, inline clip and sound, one at a time, missing files, stable layout')
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 90000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
