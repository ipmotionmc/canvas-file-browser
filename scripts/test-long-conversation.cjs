// npm run build && node_modules/.bin/electron scripts/test-long-conversation.cjs
// A conversation that stays open while an agent works for a long time: it keeps up on a slow computer and typing stays light.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-long-'))), profile = join(tmp, 'profile'), root = join(tmp, 'project')
mkdirSync(profile); mkdirSync(root)
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide(); app.commandLine.appendSwitch('lang', 'zh-CN')
let at = Date.now() - 1e7
const message = (role, text, more) => ({ id: randomUUID(), role, text, at: at += 1000, ...more })
const messages = Array.from({ length: 200 }, (_, i) => [
  message('user', '第 ' + i + ' 个要求'),
  message('assistant', `第 ${i} 场改好了。\n\n- 保留**原图**的木纹\n- 去掉重复的 \`签名\`\n- 镜头接上第二场`),
  ...['ls', 'cat', 'python'].map(name => message('tool', name + ' 分镜.csv\n' + '结果 '.repeat(200), { title: '运行命令', state: 'completed', endedAt: at + 500, step: { kind: 'command', command: name + ' 分镜.csv', outputAt: name.length + 7 } })),
  message('assistant', '接着看下一场。'),
]).flat()
const session = { id: randomUUID(), title: '毕业设计', provider: 'codex', projectRoot: root, cwd: root, createdAt: 1, updatedAt: at, status: 'idle', activity: '', messages: messages.slice(0, 2), requests: [], changes: [] }
writeFileSync(join(profile, 'agent-sessions.json'), JSON.stringify({ version: 1, sessions: [session] }))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))

async function test(win) {
  const web = win.webContents, run = code => web.executeJavaScript(code)
  const until = async (code, label) => {
    for (let n = 0; n < 200; n++) { if (await run('!!(' + code + ')').catch(() => false)) return; await wait(50) }
    throw Error('Timeout: ' + label + '\n' + await run("document.querySelector('.agent-panel')?.innerText.slice(-400)"))
  }
  const box = "document.querySelector('.agent-messages')", rows = box + '.children.length', end = `(e=>e.scrollHeight-e.scrollTop-e.clientHeight)(${box})`
  // Stands in for the agent: each update brings the whole conversation, as the main process sends it.
  let live = 0
  const update = (count, more = {}) => web.send('agent:event', { type: 'session', approvalMode: 'ask', session: { ...session, status: 'running', runId: 'run', canSteer: true, activity: 'Codex 正在处理结果', updatedAt: Date.now(),
    messages: [...messages.slice(0, count), { id: 'live', role: 'assistant', at: Date.now(), text: '正在写第 ' + ++live + ' 句' }], ...more } })
  await until("document.querySelector('.agent-message.user')", 'conversation')
  for (let n = 10; n <= messages.length; n += 10) { update(n); await wait(15) }
  await until(`${box}.innerText.includes('第 199 场')`, 'the latest message')
  assert.ok(await run(rows) <= 125, await run(rows) + ' rows are kept')
  assert.ok(await run(end) < 90, 'stays at the latest message')

  // A computer that is far too slow for it.
  web.debugger.attach('1.3')
  await web.debugger.sendCommand('Emulation.setCPUThrottlingRate', { rate: 20 })
  for (let n = 0; n < 50; n++) { update(messages.length); await wait(80) }
  const sent = Date.now()
  await until(`${box}.innerText.includes('正在写第 ${live} 句')`, 'the newest update')
  const behind = Date.now() - sent
  assert.ok(behind < 1500, 'behind by ' + behind + ' ms')
  await web.debugger.sendCommand('Emulation.setCPUThrottlingRate', { rate: 1 })

  // Someone reading earlier messages keeps them, and their place, while more arrives.
  await run(`${box}.scrollTop=0`); await wait(300)
  await run(`${box}.scrollTop=400`); await wait(300)
  const place = `(()=>{const b=${box},t=b.getBoundingClientRect().top;const e=[...b.children].find(c=>c.getBoundingClientRect().bottom>t+5);return e.innerText.slice(0,40)+Math.round(e.getBoundingClientRect().top-t)})()`
  const before = [await run(rows), await run(place)]
  for (let n = 0; n < 5; n++) { update(messages.length); await wait(60) }
  assert.deepEqual([await run(rows), await run(place)], before)

  // The prompt grows with its text up to its limit, and back.
  const height = "document.querySelector('#agent-prompt').offsetHeight", small = await run(height)
  const type = text => run(`(f=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(f,${JSON.stringify(text)});f.dispatchEvent(new InputEvent('input',{bubbles:true}))})(document.querySelector('#agent-prompt'))`)
  await type('一\n二\n三\n四'); await wait(100)
  const grown = await run(height)
  assert.ok(small < grown && grown < 140, small + ' -> ' + grown)
  await type('行\n'.repeat(30)); await wait(100); assert.equal(await run(height), 140)
  await type(''); await wait(100); assert.equal(await run(height), small)

  // Entering a path takes the whole row, and gives it back.
  const others = "[...document.querySelector('.wb-tab-row').children].filter(e=>e.id!=='directory-bar'&&getComputedStyle(e).display!=='none').length"
  assert.ok(await run(others) > 0)
  await run("document.querySelector('#directory-bar').classList.add('editing-path')"); assert.equal(await run(others), 0)
  await run("document.querySelector('#directory-bar').classList.remove('editing-path')"); assert.ok(await run(others) > 0)

  update(messages.length, { status: 'completed', runId: undefined })
  await until("!document.querySelector('.agent-send.stop')", 'the end of the turn')
  console.log('PASS long conversation,', before[0], 'rows while reading, newest update after', behind, 'ms on a slow computer')
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 60000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setBounds({ x: 0, y: 0, width: 1400, height: 900 }); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
