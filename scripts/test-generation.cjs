// npm run build && node_modules/.bin/electron scripts/test-generation.cjs
// What the user is asked before a generation is paid for, in the client: the prompt and the cost. The agent and the
// generation service are stand-ins, nothing is paid. BOHU_TEST_SHOT=<folder> keeps pictures, BOHU_TEST_THEME=dark.
const { app, nativeTheme, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-pay-'))), profile = join(tmp, 'profile'), root = join(tmp, '草原'), home = join(tmp, 'home')
for (const dir of [profile, root, home]) mkdirSync(dir, { recursive: true })
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = process.env.BOHU_TEST_THEME || 'light'
process.env.HOME = process.env.USERPROFILE = home
const requests = [], picture = readFileSync(join(__dirname, '../src/brand/app-icon.png')).toString('base64')
const server = createServer(async (req, res) => {
  if (req.url === '/v1/capabilities') return res.end(JSON.stringify({ image: true, video: true, audio: false, references: true, prompts: 'template', models: ['nano-banana-2', 'gpt-image-2', 'seedance-2.0', 'pixverse-v7'],
    prices: { 'nano-banana-2': { '1K': 30, '2K': 50 }, 'gpt-image-2': { '1K/low': 6, '1K/medium': 25, '1K/high': 96 }, 'seedance-2.0': { '720p': 80 }, 'pixverse-v7': { '720p': 32 } } }))
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  requests.push({ url: req.url, body: Buffer.concat(chunks).toString() })
  res.end(JSON.stringify({ mime: 'image/png', data: picture }) + '\n')
})
// A stand-in for Codex. It speaks the real protocol, and does in a turn what the test asks it to, one tool after the other.
process.env.PATH = join(tmp, 'bin') + delimiter + process.env.PATH
mkdirSync(join(tmp, 'bin'))
writeFileSync(join(tmp, 'bin/codex'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 99.1.0'); process.exit(0) }
const fs = require('node:fs'), base = ${JSON.stringify(tmp)}, send = data => console.log(JSON.stringify(data)), waiting = new Map(), put = (name, value) => { fs.writeFileSync(base + '/.' + name, value); fs.renameSync(base + '/.' + name, base + '/' + name) }
let next = 100, threadId = 't' + process.pid, tools = false
const call = (tool, args) => new Promise(ok => { const id = next++; waiting.set(id, ok); send({ id, method: 'item/tool/call', params: { threadId, turnId: 'u1', callId: 'c' + id, tool, arguments: args } }) })
require('node:readline').createInterface({ input: process.stdin }).on('close', () => process.exit()).on('line', async line => {
  const m = JSON.parse(line)
  if (m.method === undefined) return waiting.get(m.id)?.(m.result)
  if (m.id === undefined) return
  if (m.method === 'thread/start' || m.method === 'thread/resume') { if (m.params.dynamicTools?.length || m.method === 'thread/resume') put('told.txt', m.params.developerInstructions); tools ||= !!m.params.dynamicTools?.length || m.method === 'thread/resume'; if (m.params.threadId) threadId = m.params.threadId; if (m.params.dynamicTools?.length) put('thread.json', JSON.stringify(m.params)); return send({ id: m.id, result: { thread: { id: threadId }, model: 'test' } }) }
  if (m.method !== 'turn/start') return send({ id: m.id, result: { data: [] } })
  send({ id: m.id, result: { turn: { id: 'u1' } } })
  let said = '一匹马'
  if (tools) {
    put('prompt.txt', m.params.input[0].text)
    for (;;) {
      while (!fs.existsSync(base + '/ask')) await new Promise(r => setTimeout(r, 15))
      const { tool, args, end } = JSON.parse(fs.readFileSync(base + '/ask'))
      fs.rmSync(base + '/ask')
      if (end) { said = end; break }
      put('answer', JSON.stringify(await call(tool, args)))
    }
  }
  send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', id: 'done' + Date.now(), text: said } } })
  send({ method: 'turn/completed', params: { threadId, turn: { id: 'u1', status: 'completed' } } })
})
`, { mode: 0o700 })


let step = 'start'
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note, tries = 400) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.resolve().then(work).catch(() => false)) return; await wait(50) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,1500)')) }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(600); writeFileSync(join(process.env.BOHU_TEST_SHOT, `pay-${process.env.BOHU_TEST_THEME || 'light'}-${name}.png`), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const card = () => run("document.querySelector('.agent-ask')?.innerText ?? ''")
  const press = async (text) => { const at = `[...document.querySelectorAll('.agent-ask button')].find(b=>(b.querySelector('strong')?.firstChild?.textContent??b.innerText).trim()===${JSON.stringify(text)}&&!b.disabled)`; await until(() => run(`!!(${at})`), 'button ' + text); await run(`(${at}).click()`); await wait(80) }
  const type = (at, text) => run(`(e=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector(${JSON.stringify(at)}))`)
  const tool = (args) => { rmSync(join(tmp, 'answer'), { force: true }); writeFileSync(join(tmp, '.ask'), JSON.stringify({ tool: 'media_generate_image', args })); renameSync(join(tmp, '.ask'), join(tmp, 'ask')) }
  const result = async () => { await until(() => existsSync(join(tmp, 'answer')), 'the agent hears back'); return readFileSync(join(tmp, 'answer'), 'utf8') }
  const say = async (text) => {
    await until(() => run("!!document.querySelector('#agent-prompt')&&!document.querySelector('.agent-send.stop')"), 'composer'); rmSync(join(tmp, 'prompt.txt'), { force: true })
    await type('#agent-prompt', text); await until(() => run("(b=>!!b&&!b.disabled)(document.querySelector('.agent-send[type=submit]'))"), 'ready to send'); await run("document.querySelector('.agent-send[type=submit]').click()")
    await until(() => existsSync(join(tmp, 'prompt.txt')), 'turn began')
  }
  const finish = async (text) => { writeFileSync(join(tmp, '.ask'), JSON.stringify({ end: text })); renameSync(join(tmp, '.ask'), join(tmp, 'ask')); await until(() => run("document.querySelector('.agent-messages').innerText.includes(" + JSON.stringify(text) + ")"), 'turn is over') }
  await until(() => run("!!document.querySelector('.agent-choice')"), 'client')
  await run("document.querySelector('.guide-close,.guide button[aria-label=关闭]')?.click()")
  const prompt = '草原上一匹棕色的马，清晨的逆光，长焦，浅景深。' + '远处有雪山和薄雾，马鬃被风吹起。'.repeat(12)
  await say('画一匹马')

  const told = () => readFileSync(join(tmp, 'told.txt'), 'utf8')
  assert.match(told(), /<生成偏好>\n生成前先问我下面这些[\s\S]*- 用哪个模型/, 'the default preferences')

  // The prompt, then the cost. The model is the one the agent named, and is not asked about again.
  tool({ requestId: 'horse-1', prompt, model: 'gpt-image-2', aspectRatio: '16:9', outputPath: '马.png' })
  await until(async () => (await card()).includes('提示词这样写可以吗'), 'the prompt'); assert.ok(!(await card()).includes('积分'), 'no price beside the prompt'); await shot('1-prompt')
  await press('展开全文'); assert.ok(await run("document.querySelector('.agent-ask-detail p').innerText.endsWith('马鬃被风吹起。')"), 'all of it can be read')
  assert.ok(!(await card()).includes('模型')); await press('可以'); await press('提交')
  await until(async () => /将扣 25 积分/.test(await card()), 'the cost'); await shot('2-cost')
  assert.equal(requests.length, 0, 'nothing is sent before the last answer')
  await press('确认生成'); await press('提交')
  assert.match(await result(), /gpt-image-2|success/)
  await until(() => requests.length === 1, 'sent'); assert.match(requests[0].body, /gpt-image-2/)
  await until(() => existsSync(join(root, '马.png')), 'the picture')
  await until(() => run("document.querySelectorAll('.agent-answered').length===2"), 'what was asked stays in the conversation'); await shot('3-answered')

  // Words of the user's own go back to the agent, and nothing is paid.
  tool({ requestId: 'horse-2', prompt, aspectRatio: '16:9', outputPath: '马二.png' })
  await until(async () => (await card()).includes('提示词这样写可以吗'), 'the prompt again')
  await press('改一改'); await type('.agent-ask-own', '马换成白马'); await shot('4-change'); await press('提交')
  assert.match(await result(), /马换成白马/); assert.equal(requests.length, 1)

  // Cancelled at the last step.
  tool({ requestId: 'horse-3', prompt, aspectRatio: '16:9', outputPath: '马三.png' })
  await press('可以'); await press('提交')
  await until(async () => /将扣 30 积分/.test(await card()), 'the cost of the usual model'); await press('取消'); await press('提交')
  assert.match(await result(), /未扣费/); assert.equal(requests.length, 1); assert.ok(!existsSync(join(root, '马三.png')))
  await finish('先到这里。')

  // Without the step for the prompt only the cost is asked.
  await run("document.querySelector('.open-settings').click()")
  await until(() => run("!!document.querySelector('.preferences')"), 'settings')
  await run("[...document.querySelectorAll('.preferences nav button,.preferences [role=tab]')].find(b=>/生成服务/.test(b.innerText)).click()")
  const box = "[...document.querySelectorAll('.preferences label')].find(l=>l.innerText.includes('生成前确认提示词'))?.querySelector('input')"
  await until(() => run(`(${box})?.checked===true`), 'the switch, on by default'); await shot('5-switch'); await run(`(${box}).click()`); await until(() => run(`(${box})?.checked===false`), 'off')
  // What the user writes about generating reaches a conversation that is already there, with its next message.
  const wishes = '#media-wishes', foot = "document.querySelector('.media-wishes-foot').innerText"
  assert.match(await run(`document.querySelector('${wishes}').value`), /^生成前先问我下面这些/)
  const restore = "[...document.querySelectorAll('.media-wishes button')].find(b=>b.innerText==='恢复默认')"; assert.ok(await run(`${restore}.disabled`), 'nothing to restore yet'); await run(`document.querySelector('${wishes}').scrollIntoView({ block: 'center' })`); await shot('6-default')
  await type(wishes, '图片默认用 GPT Image 2，横版 16:9。'); await until(async () => /已保存/.test(await run(foot)), 'saved')
  await run(`document.querySelector('${wishes}').scrollIntoView({ block: 'center' })`); await shot('7-wishes')
  await run(`${restore}.click()`); await until(() => run(`document.querySelector('${wishes}').value.startsWith('生成前先问我下面这些')`), 'back to the default')
  await type(wishes, '图片默认用 GPT Image 2，横版 16:9。')
  // Closed before the pause after typing is over: still kept.
  await run("document.querySelector('.preferences header button').click()")
  await say('再来一张')
  assert.match(told(), /<生成偏好>\n图片默认用 GPT Image 2，横版 16:9。\n<\/生成偏好>/); assert.ok(!told().includes('生成前先问我下面这些'))
  tool({ requestId: 'horse-4', prompt, aspectRatio: '16:9', outputPath: '马四.png' })
  await until(async () => /将扣 30 积分/.test(await card()), 'the cost first'); assert.ok(!(await card()).includes('草原上'))
  await press('确认，本轮不再询问'); await press('提交')
  await result(); await until(() => requests.length === 2, 'sent as well')
  // Agreed for this turn: the next one is not asked about.
  tool({ requestId: 'horse-5', prompt, aspectRatio: '16:9', outputPath: '马五.png' })
  await result(); await until(() => requests.length === 3, 'without asking'); assert.equal(await card(), '')
  await finish('都好了。')
  console.log('PASS prompt, cost, the agent\'s model, answers kept, changed, cancelled, switched off, for this turn, preferences for generating')
}
const fail = async (error) => { console.error('FAIL at: ' + step, error); const w = BrowserWindow.getAllWindows()[0]; if (process.env.BOHU_TEST_SHOT && w) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'pay-failed.png'), (await w.webContents.capturePage(undefined, { stayHidden: true })).toPNG()); app.exit(1) }
setTimeout(() => void fail(Error('Test timed out')), 150_000)
app.on('quit', () => { server.close(); try { rmSync(tmp, { recursive: true, force: true }) } catch { /* The system clears it. */ } })
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setSize(1360, 900); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
server.listen(0, '127.0.0.1', () => {
  process.env.CANVAS_MEDIA_SERVICE_URL = 'http://127.0.0.1:' + server.address().port
  process.env.CANVAS_MEDIA_SERVICE_TOKEN = 'test'
  require('../out/main/index.js')
})
