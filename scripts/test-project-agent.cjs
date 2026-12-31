// npm run build && node_modules/.bin/electron scripts/test-project-agent.cjs
// A conversation in the project of a plugin: its tools, what is asked before something is deleted, taking a turn back,
// and the list of conversations below it. A stand-in for Codex speaks the real protocol.
const { app, nativeTheme } = require('electron')
const assert = require('node:assert/strict')
const { cpSync, mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-project-agent-'))), profile = join(tmp, 'profile'), root = join(tmp, '剧组开销'), other = join(tmp, '灯塔短片'), place = join(profile, 'plugins/ledger')
for (const dir of [profile, join(root, '.bohu'), other]) mkdirSync(dir, { recursive: true })
writeFileSync(join(root, '.bohu/project.json'), JSON.stringify({ version: 1, plugin: 'ledger', kind: 'book', file: '剧组开销.ledger' }))
writeFileSync(join(root, '剧组开销.ledger'), '盒饭 40\n')
cpSync(join(__dirname, '../tests/fixtures/ledger'), place, { recursive: true })
const manifest = JSON.parse(readFileSync(join(place, 'plugin.json'), 'utf8'))
manifest.projects[0] = { ...manifest.projects[0], agent: { guide: 'agent/guide.md', tools: 'agent/tools.json' } }
writeFileSync(join(place, 'plugin.json'), JSON.stringify(manifest))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = 'light'
process.env.HOME = process.env.USERPROFILE = tmp
process.env.PATH = tmp + delimiter + process.env.PATH
writeFileSync(join(tmp, 'codex'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 99.1.0'); process.exit(0) }
const fs = require('node:fs'), base = ${JSON.stringify(tmp)}, send = data => console.log(JSON.stringify(data)), waiting = new Map()
let next = 100, threadId = 't' + process.pid
const call = (tool, args) => new Promise(ok => { const id = next++; waiting.set(id, ok); send({ id, method: 'item/tool/call', params: { threadId, turnId: 'u1', callId: 'c' + id, tool, arguments: args } }) })
require('node:readline').createInterface({ input: process.stdin }).on('close', () => process.exit()).on('line', async line => {
  const m = JSON.parse(line)
  if (m.method === undefined) return waiting.get(m.id)?.(m.result)
  if (m.id === undefined) return
  if (m.method === 'thread/start') { if (m.params.dynamicTools?.length) fs.writeFileSync(base + '/thread.json', JSON.stringify(m.params)); return send({ id: m.id, result: { thread: { id: threadId }, model: 'test' } }) }
  if (m.method === 'thread/resume') { threadId = m.params.threadId; return send({ id: m.id, result: { thread: { id: threadId }, model: 'test' } }) }
  if (m.method !== 'turn/start') return send({ id: m.id, result: { data: [] } })
  const text = m.params.input[0].text
  send({ id: m.id, result: { turn: { id: 'u1' } } })
  let said = '记好了，一共 3 笔。'
  if (/删/.test(text)) said = JSON.stringify(await call('ledger_remove', { lines: ['盒饭 40'] })).includes('没有同意') ? '好，留着。' : '删掉了。'
  else { await call('ledger_list', {}); await call('ledger_receipt', {}); await call('ledger_add', { lines: ['车费 12', '场地 300'] }); fs.writeFileSync(m.params.cwd ? m.params.cwd + '/小结.md' : ${JSON.stringify(join(root, '小结.md'))}, '# 小结') }
  send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', id: 'done' + Date.now(), text: said } } })
  send({ method: 'turn/completed', params: { threadId, turn: { id: 'u1', status: 'completed' } } })
})
`, { mode: 0o700 })

let step = 'start'
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (check, note) => { step = note; for (let n = 0; n < 300; n++) { if (await Promise.race([Promise.resolve().then(() => typeof check === 'string' ? run('!!(' + check + ')') : check()).catch(() => false), wait(3000)])) return; await wait(50) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,1500)')) }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(700); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const button = (scope, text) => `[...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim()===${JSON.stringify(text)}||b.getAttribute('aria-label')===${JSON.stringify(text)})`
  const click = async (scope, text) => { const e = text === undefined ? `document.querySelector(${JSON.stringify(scope)})` : button(scope, text); await until(e, 'button ' + (text ?? scope)); await run(`(${e}).click()`) }
  const lines = () => readFileSync(join(root, '剧组开销.ledger'), 'utf8').split('\n').filter(Boolean)
  const say = async (text) => {
    await until("document.querySelector('#agent-prompt')&&!document.querySelector('.agent-send.stop')", 'composer')
    await run(`(e=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector('#agent-prompt'))`)
    await until("(b=>b&&!b.disabled)(document.querySelector('.agent-send[type=submit]'))", 'ready to send')
    await run("document.querySelector('.agent-send[type=submit]').click()")
  }
  await until("window.desktop&&document.querySelector('.project-open')", 'sidebar')
  const asked = await run("window.desktop.plugins.list().then(l=>l.find(p=>p.key==='user:ledger').permissions)")
  assert.deepEqual(asked, ['process', 'agent'])
  await run(`window.desktop.plugins.enable('user:ledger',true,${JSON.stringify(asked)},{opens:['*.ledger']})`)
  await until("document.querySelector('.project-page iframe')", 'page')
  await until("document.querySelector('.agent-choice')", 'agent')

  await say('把车费和场地记上')
  await until("document.body.innerText.includes('记好了')", 'first turn')
  assert.deepEqual(lines(), ['盒饭 40', '车费 12', '场地 300'])
  const thread = JSON.parse(readFileSync(join(tmp, 'thread.json'), 'utf8')), told = JSON.stringify(thread)
  assert.ok(told.includes('ledger_add') && told.includes('一行一笔账') && !told.includes('canvas_look'), 'its tools and its guide, and no canvas')
  await until("document.querySelector('.project-change')", 'what changed')
  assert.equal(await run("document.querySelector('.project-change>div').innerText.trim()"), '加了 2 行')
  await until("[...document.querySelectorAll('.agent-messages img')].filter(i=>i.naturalWidth>0).length===2", 'the pictures it showed')
  assert.ok(await run("[...document.querySelectorAll('.tool-detail,.agent-tools-summary,.agent-messages')].some(e=>/记账|查看账目/.test(e.innerText))"), 'steps in the words of the plugin')
  assert.deepEqual(await run("[...document.querySelectorAll('.result-files .result-label strong')].map(e=>e.innerText)"), ['小结.md'])
  assert.ok(await run("!document.querySelector('.result-files .result-action')"), 'no way to a canvas')
  // Below its project, like any other conversation.
  assert.equal(await run("document.querySelectorAll('[data-current=true] .wb-session').length"), 1)
  assert.ok(await run("!!document.querySelector('[data-current=true] .project-fold')"))
  await shot('a1-change')
  await click('.project-change button', '撤销')
  await until("document.querySelector('.project-change[data-undone]')", 'undone')
  assert.deepEqual(lines(), ['盒饭 40'])
  await shot('a2-undone')
  await click('.project-change button', '恢复')
  await until("!document.querySelector('.project-change[data-undone]')", 'and back')
  assert.deepEqual(lines(), ['盒饭 40', '车费 12', '场地 300'])
  // The file it wrote opens in a tab beside the project.
  await click('.result-files .result-main')
  await until("[...document.querySelectorAll('.wb-file-tabs [role=tab][aria-selected=true]')].some(t=>t.innerText.includes('小结'))&&document.querySelector('.project-page').hidden", 'its file in a tab')
  await shot('a3-file')
  await click('.project-home')
  await until("!document.querySelector('.project-page').hidden", 'back at the project')

  await say('删掉盒饭')
  await until("document.querySelector('.agent-request')", 'asked')
  assert.deepEqual(await run("(r=>[r.querySelector('h3').innerText,r.querySelector('pre').innerText,...[...r.querySelectorAll('button')].map(b=>b.innerText)])(document.querySelector('.agent-request'))"), ['删除 1 行？', '盒饭 40', '取消', '删除 1 行'])
  assert.ok(await run("!document.querySelector('.agent-cursors')"), 'no hand on a canvas that is not there')
  await shot('a4-asks')
  await click('.agent-request button', '取消')
  await until("document.body.innerText.includes('好，留着。')", 'no')
  assert.equal(lines().length, 3)
  await say('还是删掉盒饭')
  await click('.agent-request button', '删除 1 行')
  await until("document.body.innerText.includes('删掉了。')", 'yes')
  assert.deepEqual(lines(), ['车费 12', '场地 300'])
  assert.equal(await run("document.querySelectorAll('.project-change').length"), 2)

  // It belongs to this project: another one does not show it, and it is there again afterwards.
  assert.ok(existsSync(join(root, '.canvas')))
  await run(`window.desktop.agent.snapshot().then(s=>s.sessions.map(x=>x.projectRoot))`).then((roots) => assert.deepEqual(roots, [root]))
  // What it tells the agent is no secret.
  await click('.wb-tab-row button', '更多')
  await click('.canvas-menu [role=menuitem]', '详情与权限')
  await until("document.querySelector('.plugin-guide pre')?.textContent.includes('一行一笔账')", 'its guide')
  await run("document.querySelector('.plugin-guide details').open=true;document.querySelector('.plugin-guide').scrollIntoView({block:'center'})")
  await shot('a5-guide')
  await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  await until("!document.querySelector('.plugin-center')", 'closed')
  // Switched off, the conversation is an ordinary one.
  await run("window.desktop.plugins.permit('user:ledger','agent',false)")
  await assert.rejects(run("window.desktop.agent.snapshot().then(s=>{const m=s.sessions[0].messages.findLast(m=>m.projectChange);return window.desktop.agent.undoProject(s.sessions[0].id,m.id,true)})"), /已关闭/)
  assert.ok(await run("!document.querySelector('.project-page').hidden"), 'the page stays')
  console.log('PASS tools, guide, steps, change, undo, file, question, conversation list, permission')
}
const fail = (error) => { console.error('FAIL at: ' + step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 120000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setSize(1440, 900)
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
