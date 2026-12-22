// npm run build && node_modules/.bin/electron scripts/test-agent-images.cjs
// Real Electron, IPC, file protocol and Claude SDK. A stream-json peer returns captures of this window.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-images-')))
const profile = join(tmp, 'profile'), root = join(tmp, 'project')
mkdirSync(profile)
mkdirSync(join(root, 'shots'), { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
process.env.PATH = tmp + delimiter + process.env.PATH
writeFileSync(join(tmp, 'claude'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.311 (test)'); process.exit(0) }
const fs = require('node:fs')
const send = data => console.log(JSON.stringify(data))
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
 const data = JSON.parse(line)
 if (data.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: data.request_id, response: { models: [] } } })
 if (data.type !== 'user') return
 const text = data.message.content[0].text
 const session_id = 'dcbbbf5b-4b1f-41a8-8c22-5c0e20e3c3f0'
 send({ type: 'system', subtype: 'init', session_id })
 const count = text.includes('many') ? 5 : 1
 for (let i = 0; i < count; i++) {
  const id = 'tool-' + count + '-' + i
  send({ type: 'assistant', session_id, message: { id: 'use' + id, content: [{ type: 'tool_use', id, name: 'mcp__browser__take_screenshot', input: { page: i } }] } })
  send({ type: 'user', session_id, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [
   { type: 'text', text: 'captured' },
   { type: 'image', source: { type: 'base64', media_type: 'image/png', data: fs.readFileSync(${JSON.stringify(tmp)} + '/' + i + '.png').toString('base64') } } ] }] } })
 }
 const reply = count > 1 ? 'All five pages are captured.' : 'Saved the page:\\n\\n![Home page](shots/home%20page.png)\\n\\n![Remote](https://example.com/a.png)\\n\\n![Lost](shots/lost.png)'
 send({ type: 'assistant', session_id, message: { id: 'reply' + count, content: [{ type: 'text', text: reply }] } })
 send({ type: 'result', session_id, subtype: 'success', is_error: false, result: reply, queued_turn_count: 0 })
})
`, { mode: 0o700 })
async function test(win) {
  const web = win.webContents
  const run = code => web.executeJavaScript(code)
  const until = async code => {
    for (let n = 0; n < 200; n++) { if (await run('!!(' + code + ')')) return; await wait(55) }
    throw Error('Timeout: ' + code + ' ' + await run("document.querySelector('.agent-messages')?.innerText.slice(-400)"))
  }
  const shot = async name => {
    if (!process.env.BOHU_TEST_SHOT) return
    await wait(400)
    writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await web.capturePage()).toPNG())
  }
  const send = async text => {
    await run(`(()=>{const el=document.querySelector('#agent-prompt');el.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(text)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await wait(60)
    await run("document.querySelector('#agent-prompt').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))")
  }
  const key = async keyCode => { for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode }); await wait(120) }
  const loaded = selector => `(l=>l.length&&l.every(i=>i.complete&&i.naturalWidth>40))([...document.querySelectorAll(${JSON.stringify(selector)})])`
  await until("document.querySelector('#agent-prompt') && document.querySelector('.agent-choice')?.innerText.includes('Claude')")
  await wait(300)
  const { width, height } = await run('({width:innerWidth,height:innerHeight})')
  const crops = [[0, 0, width, height], [160, 0, 500, height], [500, 0, width - 500, height], [500, 0, width - 500, 300], [0, 0, 400, 300]]
  for (const [i, [x, y, w, h]] of crops.entries())
    writeFileSync(join(tmp, i + '.png'), (await web.capturePage({ x, y, width: w, height: h })).toPNG())
  writeFileSync(join(root, 'shots', 'home page.png'), (await web.capturePage()).toPNG())

  await send('one')
  await until(loaded('.tool-steps .shot img') + " && document.querySelectorAll('.tool-steps .shot').length===1")
  await until(loaded('.agent-message.assistant .shot img'))
  await until("document.querySelector('.shot-missing')?.textContent==='Lost'")
  const reply = "document.querySelector('.agent-message.assistant')"
  assert.equal(await run(reply + ".querySelectorAll('.shot').length"), 1)
  assert.ok(await run(reply + ".innerText.includes('Remote')"))
  assert.ok(!await run("document.querySelector('.agent-messages').innerHTML.includes('example.com')"))
  await shot('single')
  await until("!document.querySelector('.agent-send.stop')")
  await send('many')
  await until("document.querySelectorAll('.tool-steps')[1]?.querySelectorAll('.shot').length===3")
  await until("document.querySelector('.agent-messages').innerText.includes('All five')")
  const group = "document.querySelectorAll('.tool-steps')[1]"
  assert.equal(await run(group + ".querySelector('.shot-more').textContent"), '+2')
  assert.ok(await run("(e=>e.scrollWidth<=e.clientWidth+1)(document.querySelector('.agent-messages'))"))
  await until(loaded('.tool-steps .shot img'))
  await shot('gallery')

  // A picture attached by the user is shown with the request and can open in the workspace.
  await run(`window.desktop.agent.snapshot().then(s=>window.desktop.agent.send({sessionId:s.sessions[0].id,text:'look',references:[{path:${JSON.stringify(join(root, 'shots', 'home page.png'))},name:'home page.png',kind:'file'}]}))`)
  await until(loaded('.agent-message.user .shot img'))
  await until("!document.querySelector('.agent-send.stop')")
  await run("document.querySelector('.agent-message.user .shot').click()")
  await until("document.querySelectorAll('.shot-viewer header button').length===2")
  await key('Escape')
  await until("!document.querySelector('.shot-viewer')")

  const label = "document.querySelector('.shot-viewer header span').textContent"
  win.focus(); web.focus()
  // A scripted click does not move focus the way a pointer does.
  await run("(e=>{e.focus();e.click()})(" + group + ".querySelectorAll('.shot')[2])")
  await until("document.querySelector('.shot-viewer[open]') && " + loaded('.shot-stage img'))
  assert.equal(await run(label), '5 / 5')
  assert.deepEqual(await run("(r=>[r.x,r.y,r.width,r.height])(document.querySelector('.shot-viewer').getBoundingClientRect())"), [0, 0, width, height])
  const view = await run("window.localStorage.getItem('agent-view')")
  for (let i = 0; i < 4; i++) await key('Left')
  assert.equal(await run(label), '1 / 5')
  await until(loaded('.shot-stage img'))
  await shot('viewer')
  const size = "document.querySelector('.shot-stage img').getBoundingClientRect().width"
  const fitted = await run(size)
  assert.ok(fitted <= width - 128 + 1)
  await run("document.querySelector('.shot-stage img').click()")
  assert.ok(await run(size) > fitted)
  await key('Right')
  assert.equal(await run(label), '2 / 5')
  assert.equal(await run("document.querySelector('.shot-stage').dataset.actual"), 'false')
  await key('Escape')
  await until("!document.querySelector('.shot-viewer')")
  assert.ok(await run("document.activeElement.classList.contains('shot')"))
  assert.equal(await run("window.localStorage.getItem('agent-view')"), view)

  // Reload from disk: pictures belong to the saved conversation, not to this window.
  const reload = new Promise(resolve => web.once('did-finish-load', resolve))
  web.reload()
  await reload
  await until("document.querySelectorAll('.tool-steps .shot').length===5")
  await run("document.querySelector('.agent-messages').scrollTop=0")
  await until("(i=>i?.complete&&i.naturalWidth>40)(document.querySelector('.tool-steps .shot img'))")
  assert.equal(await run("fetch('cfb://agent-image/unknown/" + 'a'.repeat(64) + ".png').then(r=>r.status)"), 404)
  console.log('PASS inline, gallery, attachments, full window, keyboard, zoom, reload and inert remote images')
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 60000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript("localStorage.setItem('agent-provider','\"claude\"')")
      const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve))
      win.webContents.reload()
      await loaded
      await test(win)
      app.exit(0)
    } catch (error) { fail(error) }
  })
})
require('../out/main/index.js')
