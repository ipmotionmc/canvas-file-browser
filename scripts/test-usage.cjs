// npm run build && node_modules/.bin/electron scripts/test-usage.cjs
// Real Electron, IPC and Claude SDK. A deterministic stream-json peer replaces the model and the account.
const { app, session: sessions } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-usage-')))
const profile = join(tmp, 'profile'), root = join(tmp, '灯塔'), left = join(tmp, 'used.json'), saved = join(tmp, 'usage.csv')
for (const dir of [profile, root]) mkdirSync(dir)
writeFileSync(left, '14')
app.setPath('userData', profile); app.setPath('sessionData', profile)
app.commandLine.appendSwitch('lang', 'zh-CN')
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
process.env.PATH = tmp + delimiter + process.env.PATH
// Installed, newer than any other here and signed out, so the real one is not asked.
writeFileSync(join(tmp, 'codex'), '#!/bin/sh\n[ "$1" = --version ] && echo "codex-cli 99.0.0" && exit 0\nexit 1\n', { mode: 0o700 })
writeFileSync(join(tmp, 'claude'), `#!/usr/bin/env node
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.352 (test)'); process.exit(0) }
let held = 0
const held_file = ${JSON.stringify(join(tmp, 'held.json'))}, go = ${JSON.stringify(join(tmp, 'go'))}
const hold = n => fs.writeFileSync(held_file, String(held = n))
const context = () => { const total = fs.existsSync(held_file) ? +fs.readFileSync(held_file, 'utf8') : 0; return { totalTokens: total, maxTokens: 200000, rawMaxTokens: 200000, percentage: total / 2000, isAutoCompactEnabled: true, autoCompactThreshold: 167000,
  categories: [{ id: 'system_prompt', name: 'System prompt', tokens: 3000, kind: 'used' }, { id: 'system_tools', name: 'System tools', tokens: 15000, kind: 'used' }, { id: 'skills', name: 'Skills', tokens: 2000, kind: 'used' }, { id: 'messages', name: 'Messages', tokens: total - 20000, kind: 'used' }, { id: 'free_space', name: 'Free space', tokens: 200000 - total, kind: 'free' }],
  messageBreakdown: { toolCallTokens: 100, toolResultTokens: total > 40000 ? 11900 : 0, toolCallsByType: total > 40000 ? [{ name: 'Bash', callTokens: 100, resultTokens: 11900 }] : [] } } }
const send = data => console.log(JSON.stringify(data)), totals = ${JSON.stringify(join(tmp, 'totals.json'))}
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
 const data = JSON.parse(line)
 if (data.type === 'control_request') return send({ type: 'control_response', response: { subtype: 'success', request_id: data.request_id,
   response: data.request.subtype === 'initialize' ? { models: [], commands: [], agents: [], account: {} } : data.request.subtype === 'get_usage' ? { session: {}, subscription_type: 'team', rate_limits_available: true,
     rate_limits: { five_hour: { utilization: +fs.readFileSync(${JSON.stringify(left)}, 'utf8'), resets_at: new Date(Date.now() + 90 * 60000).toISOString() }, seven_day: { utilization: 3, resets_at: new Date(Date.now() + 4 * 864e5).toISOString() } } } : data.request.subtype === 'get_context_usage' ? context() : {} } })
 if (data.type !== 'user') return
 const said = JSON.stringify(data.message.content), session_id = 'dcbbbf5b-4b1f-41a8-8c22-5c0e20e3c3f0', model = 'claude-opus-9'
 // Asked for a name for the conversation, which is not part of it.
 if (said.includes('用户：')) return send({ type: 'result', session_id: 'ffffbf5b-4b1f-41a8-8c22-5c0e20e3c3f0', subtype: 'success', is_error: false, result: '', queued_turn_count: 0, usage: {}, modelUsage: {} })
 if (said.includes('/compact')) {
  send({ type: 'system', subtype: 'status', status: 'compacting', session_id })
  return setTimeout(() => {
   hold(24000)
   send({ type: 'system', subtype: 'status', status: null, compact_result: 'success', session_id })
   send({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 50000, post_tokens: 4000 }, session_id })
   send({ type: 'result', session_id, subtype: 'success', is_error: false, result: '', queued_turn_count: 0, usage: {}, modelUsage: {} })
  }, 700)
 }
 const event = e => send({ type: 'stream_event', session_id, parent_tool_use_id: null, event: e })
 if (!said.includes('第一轮')) return answer()
 // A step in between: what it gave back is what the next call holds more.
 send({ type: 'system', subtype: 'init', session_id, model })
 event({ type: 'message_start', message: { id: 'm1', usage: { input_tokens: 30000, output_tokens: 1 } } })
 send({ type: 'assistant', session_id, parent_tool_use_id: null, message: { id: 'm1', model, usage: { input_tokens: 30000, output_tokens: 1 }, content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'cat 剧本.txt' } }] } })
 event({ type: 'message_delta', usage: { input_tokens: 30000, output_tokens: 500 } })
 hold(32000)
 send({ type: 'user', session_id, parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '第一场' }] } })
 const timer = setInterval(() => { if (!fs.existsSync(go)) return; clearInterval(timer); event({ type: 'message_start', message: { id: 'm2', usage: { input_tokens: 42500, output_tokens: 1 } } }); answer() }, 50)
 function answer() {
 // The real CLI resumes with the totals of the whole conversation.
 const old = fs.existsSync(totals) ? +fs.readFileSync(totals, 'utf8') : 0, turn = old ? 50000 : 120000
 fs.writeFileSync(totals, String(old + turn))
 hold(turn)
 const usage = { input_tokens: turn - 1000 - turn / 2, cache_read_input_tokens: turn / 2, cache_creation_input_tokens: 0, output_tokens: 1000 }
 send({ type: 'system', subtype: 'init', session_id, model })
 send({ type: 'assistant', session_id, parent_tool_use_id: null, message: { id: 'a' + Date.now(), model, usage, content: [{ type: 'text', text: 'reply' }] } })
 send({ type: 'result', session_id, subtype: 'success', is_error: false, result: 'reply', queued_turn_count: 0, usage,
   modelUsage: { [model]: { inputTokens: (old + turn) / 2 - (old ? 2000 : 1000), cacheReadInputTokens: (old + turn) / 2, cacheCreationInputTokens: 0, outputTokens: old ? 2000 : 1000, contextWindow: 200000, costUSD: 1 } } })
 }
})
`, { mode: 0o700 })
let step = ''
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const text = (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g,' ').trim() ?? ''`)
  const until = async (work, note) => { step = note; for (let n = 0; n < 200; n++) { if (await work()) return; await wait(50) } throw Error('Timeout: ' + note) }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(400); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'usage-' + name + '.png'), (await web.capturePage()).toPNG()) } }
  const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const refresh = async () => { await until(() => run("!document.querySelector('.usage-card header button').disabled"), 'idle'); await click('.usage-card header button') }
  // Shown while the pointer rests on the ring.
  const tip = () => run("document.querySelector('.usage-tip')?.textContent.replace(/\\s+/g,' ').trim() ?? ''")
  const say = async (words) => {
    await run(`(e=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(words)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector('#agent-prompt'))`)
    await until(() => run("!document.querySelector('.agent-send[type=submit]').disabled"), 'ready to send')
    await click('.agent-send[type=submit]')
  }
  // Someone working in another window must not close what is under test.
  await run("window.addEventListener('blur',e=>e.stopImmediatePropagation(),true)")
  await until(() => run("!!document.querySelector('.usage-entry') && !!document.querySelector('#agent-prompt')"), 'entry')
  assert.match(await tip(), /^今天在这里用了 0 Token/)
  assert.equal(await run("!!document.querySelector('.context-meter')"), false, 'nothing to say before anything was used')
  await run("window.desktop.agent.create('claude'," + JSON.stringify(root) + ")")
  await until(() => run("!!document.querySelector('.wb-session')"), 'conversation')
  await click('.wb-session')

  await say('第一轮')
  await until(async () => await text('.context-meter') === '16%', 'the ring moves while the turn runs')
  await click('.context-meter')
  await until(async () => /本轮结束后可以压缩/.test(await text('.context-card')), 'details while it runs')
  assert.equal(await run("document.querySelector('.context-compact').disabled"), true)
  await click('.context-meter'); writeFileSync(join(tmp, 'go'), '')
  await until(async () => /用了 12 万 Token/.test(await tip()), 'the first turn')
  await until(async () => await text('.context-meter') === '60%', 'the ring at the end of the turn')
  // What a step gave back is written on it, once it is worth a word.
  await run("document.querySelectorAll('.tool-steps button[aria-expanded=false]').forEach(b=>b.click())")
  await until(async () => await text('.step-cost') === '1.2 万', 'tokens of the step')
  await wait(500)
  await say('第二轮')
  await until(async () => /用了 17 万 Token/.test(await tip()), 'the second turn adds only its own tokens')
  await until(async () => await text('.context-meter') === '25%', 'the ring after the second turn')
  await shot('chat')
  await click('.context-meter')
  await until(async () => /工具结果/.test(await text('.context-card')), 'details')
  assert.match(await text('.context-card'), /^上下文 25% 5 万 \/ 20 万 · 到 84% 时自动压缩 工具结果 1.2 万 Bash 1.2 万 对话内容 1.8 万 系统与工具说明 1.8 万 技能 2,000 压缩会话 .* 本会话累计 17 万 Token$/)
  await shot('context')
  await click('.context-compact')
  await until(() => run("!document.querySelector('.context-card')"), 'the details get out of the way')
  await until(async () => /正在压缩会话/.test(await text('.agent-messages')), 'says that it compacts')
  await until(async () => await text('.context-meter') === '12%' && /已压缩会话 · 5 万 → 2.4 万/.test(await text('.compact-notice')), 'room again')
  assert.match(await text('.agent-messages'), /第二轮/, 'the messages stay')
  assert.equal(await run("window.desktop.agent.snapshot().then(s=>s.sessions[0].status)"), 'completed')
  assert.equal(await run("!!document.querySelector('.context-card')"), false, 'and stay away')
  await shot('compacted')

  // The account counts everything done with it, and warns when little is left.
  await click('.usage-entry')
  await until(async () => /Claude Code 5 小时 86% 1 小时 (29|30|31) 分后重置 每周 97%/.test(await text('.usage-card')), 'account')
  assert.match(await text('.usage-card'), /今天在这里用掉的 Token 17 万 本月 17 万/)
  await until(async () => /Codex 暂时读不到额度/.test(await text('.usage-card')), 'a signed-out CLI')
  await shot('card')
  writeFileSync(left, '88')
  await refresh()
  await until(async () => await run("document.querySelector('.usage-entry').dataset.low") === 'low', 'warning')
  assert.match(await text('.low-account'), /^Claude Code 5 小时 剩 12% · 1 小时/)
  writeFileSync(left, '100')
  await refresh()
  await until(async () => await run("document.querySelector('.usage-entry').dataset.low") === 'out', 'used up')
  await shot('out')
  await run("document.querySelector('.usage-card').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  await until(() => run("!document.querySelector('.usage-card')"), 'closed with Escape')
  assert.match(await tip(), /Claude Code 5 小时 已用完 · 1 小时/)

  // The conversation can be put away. Its way back is always the first thing in the bar.
  const shown = () => run("getComputedStyle(document.querySelector('.wb-conversation')).display !== 'none'")
  await click('[aria-label="收起 Agent 对话"]')
  await until(async () => !await shown() && run("document.querySelector('.wb-tab-row').firstElementChild.matches('.wb-open-chat')"), 'conversation put away')
  await run("document.querySelector('.project-open').click()")
  await wait(300)
  assert.equal(await shown(), false, 'a click on a project does not bring it back')
  // A click made by a script reaches every button. A real one moves the window where the title bar says so:
  // the browser adds and removes those areas in document order, whatever is painted on top.
  const lost = () => run(`(() => {
    const areas = [...document.querySelectorAll('*')].map((e) => [getComputedStyle(e).webkitAppRegion, e.getBoundingClientRect()]).filter(([r]) => r === 'drag' || r === 'no-drag')
    return [...document.querySelectorAll('button')].filter((b) => b.getClientRects().length && b.getBoundingClientRect().top < 46).filter((b) => {
      const box = b.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2
      return areas.findLast(([, a]) => x >= a.left && x <= a.right && y >= a.top && y <= a.bottom)?.[0] === 'drag' || !b.contains(document.elementFromPoint(x, y))
    }).map((b) => b.title || b.getAttribute('aria-label') || b.textContent)
  })()`)
  assert.deepEqual(await lost(), [], 'conversation away')
  await click('[title="收起侧边栏"]')
  await until(() => run("!!document.querySelector('.wb-reopen')"), 'both away')
  assert.deepEqual(await lost(), [], 'both away')
  await click('.wb-open-chat')
  await until(shown, 'conversation back')
  assert.deepEqual(await lost(), [], 'side bar away')
  await click('[aria-label="展开完整对话"]')
  await until(() => run("!!document.querySelector('.view-conversation')"), 'only the conversation')
  assert.deepEqual(await lost(), [], 'only the conversation')
  await click('.wb-reopen button')
  await until(() => run("!!document.querySelector('.wb-sidebar')"), 'side bar back')
  assert.deepEqual(await lost(), [], 'side bar back')
  await click('[title="恢复三栏"]')

  // Details.
  await click('.usage-entry')
  await click('.usage-more')
  await until(async () => /17 万/.test(await text('.usage-totals')), 'page')
  assert.match(await text('.usage-table tbody'), /^灯塔 17 万 – 100%$/)
  await run("[...document.querySelectorAll('.usage-tabs button')].find(b=>b.textContent==='按模型').click()")
  assert.match(await text('.usage-table tbody'), /^claude-opus-9 Claude Code 17 万/)
  await run("[...document.querySelectorAll('.usage-tabs button')].find(b=>b.textContent==='按会话').click()")
  assert.match(await text('.usage-table tbody'), /^第一轮 灯塔 17 万/)
  await run("[...document.querySelectorAll('.usage-bars button')].at(-1).dispatchEvent(new PointerEvent('pointerover',{bubbles:true}))")
  await until(async () => /Claude Code 17 万$/.test(await text('.usage-chart-head output')), 'reading of a day')
  await shot('page')
  sessions.defaultSession.once('will-download', (_e, item) => item.setSavePath(saved))
  await click('.usage-save')
  await until(() => existsSync(saved) && readFileSync(saved, 'utf8').includes('claude-opus-9'), 'export')
  assert.match(readFileSync(saved, 'utf8'), /"claude","claude-opus-9","[^"]*灯塔","第一轮",168000,85000,2000,0/)
  await click('.usage-page header button')
  await until(() => run("!document.querySelector('.usage-page') && !!document.querySelector('#stage')"), 'back in the workspace')
  console.log('PASS turns, resumed totals, context while running, step costs, details, compaction, account, warnings, details, export')
}
const fail = (error) => { console.error('FAIL at', step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 60000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), async (error) => { if (process.env.BOHU_TEST_SHOT) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'usage-failed.png'), (await win.webContents.capturePage()).toPNG()); fail(error) }))
})
require(process.env.BOHU_PAYLOAD || '../out/main/index.js')
