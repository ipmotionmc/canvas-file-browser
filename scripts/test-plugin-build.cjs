// npm run build && node_modules/.bin/electron scripts/test-plugin-build.cjs
// From a wish to a working plugin. A deterministic Codex app-server replaces the model; everything else is real.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-build-')))
const profile = join(tmp, 'profile'), root = join(tmp, 'project')
mkdirSync(profile)
mkdirSync(root)
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
writeFileSync(join(root, '镜头.shots'), '远景 | 灯塔\n近景 | 守塔人')
process.env.PATH = tmp + delimiter + process.env.PATH
writeFileSync(join(tmp, 'codex'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 99.0.0'); process.exit(0) }
const fs = require('node:fs'), path = require('node:path'), log = ${JSON.stringify(join(tmp, 'log.json'))}
const send = data => console.log(JSON.stringify(data)), answers = new Map(), seen = {}
let next = 100
const check = args => new Promise(done => { const id = next++; answers.set(id, done); send({ id, method: 'item/tool/call', params: { threadId: 't', turnId: 'u', callId: 'c' + id, tool: 'plugin_check', arguments: args } }) })
async function build(cwd) {
  const manifest = JSON.parse(fs.readFileSync(path.join(cwd, 'plugin.json')))
  manifest.views[0].files = ['*.shots']
  fs.writeFileSync(path.join(cwd, 'plugin.json'), JSON.stringify(manifest))
  const page = script => '<!doctype html><meta charset="utf-8"><h1>分镜</h1><ul></ul><script src="bohu.js"></script><script>' + script + '</script>'
  fs.writeFileSync(path.join(cwd, 'ui/index.html'), page('bohu.ready.then(() => brokenName())'))
  seen.first = await check({ sample: '镜头.shots' })
  fs.writeFileSync(path.join(cwd, 'ui/index.html'), page("bohu.files.read().then(({text}) => { document.querySelector('ul').innerHTML = text.split('\\\\n').map(l => '<li>' + l + '</li>').join('') })"))
  seen.second = await check({ sample: '镜头.shots' })
  fs.writeFileSync(log, JSON.stringify(seen))
  send({ method: 'item/completed', params: { threadId: 't', item: { type: 'agentMessage', id: 'm', text: '插件写好了。' } } })
  send({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'u', status: 'completed' } } })
}
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params, result } = JSON.parse(line)
  if (!method) return answers.get(id)?.(result)
  if (id === undefined) return
  if (method === 'thread/start') { seen.tools = (params.dynamicTools ?? []).map(t => t.name); seen.instructions = params.developerInstructions; send({ id, result: { thread: { id: 't' }, model: 'test' } }) }
  else if (method === 'turn/start') { seen.cwd = params.cwd; seen.writable = params.sandboxPolicy.writableRoots; send({ id, result: { turn: { id: 'u' } } }); if (seen.tools.length) void build(params.cwd)
    // Asked for a title. It has no tools and nothing to write.
    else send({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'u', status: 'completed' } } }) }
  else send({ id, result: method === 'model/list' ? { data: [] } : {} })
})
`, { mode: 0o700 })

let step = ''
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note) => { step = note; for (let n = 0; n < 400; n++) { if (await work()) return; await wait(50) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,1500)')) }
  const fill = (selector, text) => run(`((e)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector(${JSON.stringify(selector)}))`)
  await until(() => run("window.desktop.agent.snapshot().then(s=>s.installations.some(i=>i.provider==='codex'&&i.available)&&!!document.querySelector('.agent-choice'))"), 'agent')
  await until(() => run("[...document.querySelectorAll('.wb button')].some(b=>b.textContent.trim()==='Plugins')"), 'entry')
  await run("[...document.querySelectorAll('.wb button')].find(b=>b.textContent.trim()==='Plugins').click()")
  await until(() => run("!!document.querySelector('.plugin-center .skill-intro .primary')"), 'plugins')
  await run("document.querySelector('.plugin-center .skill-intro .primary').click()")
  await until(() => run("!!document.querySelector('.plugin-build')"), 'form')
  await run("document.querySelectorAll('.plugin-build [type=radio]')[1].click()")
  await fill('.plugin-build input:not([type])', 'Shot list')
  await fill('.plugin-build textarea', '把 .shots 文件显示成镜头列表')
  await run("document.querySelector('.plugin-build').requestSubmit()")
  await until(() => run("document.querySelector('.agent-messages')?.innerText.includes('插件写好了')"), 'conversation')
  const seen = JSON.parse(readFileSync(join(tmp, 'log.json'), 'utf8'))
  const [id] = readdirSync(join(root, '.bohu', 'plugins'))
  assert.equal(id, 'shot-list')
  assert.deepEqual([seen.tools, seen.cwd, seen.writable], [['plugin_check'], join(root, '.bohu', 'plugins', id), [join(root, '.bohu', 'plugins', id)]])
  assert.match(seen.instructions, /files\.read[\s\S]*plugin_check/)
  assert.equal(seen.first.success, false)
  assert.match(seen.first.contentItems[0].text, /brokenName is not defined/)
  assert.equal(seen.second.success, true, seen.second.contentItems[0].text)
  assert.match(seen.second.contentItems[0].text, /守塔人/)
  assert.ok(await run("document.querySelector('.agent-messages').innerText.includes('检查插件')"))
  assert.ok(await run("!document.querySelector('.plugin-offscreen')"))
  // Ready to use at once, without asking: it was made here and wants no permission.
  const entry = (await run(`window.desktop.list(${JSON.stringify(root)})`)).find((e) => e.name === '镜头.shots')
  assert.equal(entry.plugin?.name, 'Shot list')
  if (process.env.BOHU_TEST_SHOT) { await wait(600); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'build.png'), (await web.capturePage()).toPNG()) }
  console.log('PASS wish, sandboxed conversation, checks with real pages, finished plugin')
}
const fail = (error) => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out at: ' + step)), 60000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
