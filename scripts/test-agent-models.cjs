// npm run build && node_modules/.bin/electron scripts/test-agent-models.cjs
// Real Electron, IPC and Claude SDK. A deterministic stream-json peer replaces the model.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-models-')))
const profile = join(tmp, 'profile'), root = join(tmp, 'project'), log = join(tmp, 'models.log')
mkdirSync(profile)
mkdirSync(root)
writeFileSync(log, '')
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
process.env.PATH = tmp + delimiter + process.env.PATH
writeFileSync(join(tmp, 'claude'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.311 (test)'); process.exit(0) }
const at = process.argv.findIndex(a => a === '--model' || a.startsWith('--model='))
const model = at < 0 ? '' : process.argv[at].split('=')[1] ?? process.argv[at + 1]
const full = { '': 'claude-opus-9', opus: 'claude-opus-9', haiku: 'claude-haiku-9' }
const send = data => console.log(JSON.stringify(data))
const models = [
 { value: 'default', resolvedModel: 'claude-opus-9', displayName: 'Default (recommended)', description: '' },
 { value: 'opus', resolvedModel: 'claude-opus-9', displayName: 'Opus 9', description: '' },
 { value: 'haiku', resolvedModel: 'claude-haiku-9', displayName: 'Haiku 9', description: '' },
]
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
 const data = JSON.parse(line)
 if (data.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: data.request_id,
   response: data.request.subtype === 'initialize' ? { models, commands: [], agents: [], account: {} } : { applied: { model: 'claude-opus-9' } } } })
 if (data.type !== 'user') return
 require('node:fs').appendFileSync(${JSON.stringify(log)}, (model || 'unset') + '\\n')
 const session_id = 'dcbbbf5b-4b1f-41a8-8c22-5c0e20e3c3f0'
 send({ type: 'system', subtype: 'init', session_id, model: full[model] })
 setTimeout(() => {
  send({ type: 'assistant', session_id, message: { id: 'a' + Date.now(), content: [{ type: 'text', text: 'reply' }] } })
  send({ type: 'result', session_id, subtype: 'success', is_error: false, result: 'reply', queued_turn_count: 0 })
 }, 900)
})
`, { mode: 0o700 })
async function test(win) {
  const web = win.webContents
  const run = code => web.executeJavaScript(code)
  const until = async code => {
    for (let n = 0; n < 200; n++) { if (await run('!!(' + code + ')')) return; await wait(55) }
    throw Error('Timeout: ' + code + ' ' + await run("document.querySelector('.agent-dock')?.innerText"))
  }
  const shot = async name => {
    if (!process.env.BOHU_TEST_SHOT) return
    await wait(300)
    writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await web.capturePage()).toPNG())
  }
  const fits = async () => {
    const sizes = await run("(()=>{const e=document.querySelector('.agent-tools');return [e.scrollWidth,e.clientWidth]})()")
    const parts = await run("[...document.querySelectorAll('.agent-tools > *')].map(e=>e.className+':'+Math.round(e.getBoundingClientRect().width))")
    assert.ok(sizes[0] <= sizes[1] + 1, JSON.stringify([sizes, parts]))
    // Shrinking must not squeeze the name away while the picker is usable.
    assert.ok(await run("(e=>!e || e.disabled || e.querySelector('span').getBoundingClientRect().width>=36)(document.querySelector('.agent-model'))"), JSON.stringify(parts))
  }
  const picker = "document.querySelector('.agent-model')"
  const choose = async label => {
    await run(picker + '.click()')
    await until("document.querySelector('.ui-select-list')")
    await shot('list-' + label.replace(' ', ''))
    await run(`[...document.querySelectorAll('.ui-select-list [role=option]')].find(o=>o.textContent.startsWith(${JSON.stringify(label)})).click()`)
    await until(picker + `.innerText.trim()===${JSON.stringify(label)}`)
  }
  const send = async text => {
    await run(`(()=>{const el=document.querySelector('#agent-prompt');el.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(text)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await wait(60)
    await run("document.querySelector('#agent-prompt').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))")
    await until("document.querySelector('.agent-send.stop')")
    assert.ok(await run(picker + '.disabled'))
    await fits()
    await until("!document.querySelector('.agent-send.stop')")
  }
  await until("document.querySelector('#agent-prompt') && " + picker)
  await until(picker + ".innerText.trim()==='Opus 9'")
  await shot('initial')
  await fits()
  await run(picker + '.click()')
  await until("document.querySelector('.ui-select-list')")
  assert.equal(await run("document.querySelectorAll('.ui-select-list [role=option]').length"), 2)
  await run(picker + '.click()')
  await send('one')
  await choose('Haiku 9')
  await fits()
  await send('two')
  await until(picker + ".innerText.trim()==='Haiku 9'")
  // Returning to the default inside a conversation must be explicit: threads remember their model.
  await choose('Opus 9')
  await send('three')
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['unset', 'haiku', 'opus'])
  const session = await run('window.desktop.agent.snapshot().then(s=>s.sessions[0])')
  assert.equal(session.usedModel, 'claude-opus-9')
  assert.equal(session.status, 'completed')
  await shot('done')
  console.log('PASS list, default, switch and explicit return to default')
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 60000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () =>
    win.webContents.executeJavaScript("localStorage.getItem('agent-provider')").then(async provider => {
      if (provider !== '"claude"') {
        await win.webContents.executeJavaScript("localStorage.setItem('agent-provider','\"claude\"')")
        const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve))
        win.webContents.reload()
        await loaded
      }
      await test(win)
      app.exit(0)
    }).catch(fail))
})
require('../out/main/index.js')
