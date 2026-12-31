// npm run build && node_modules/.bin/electron scripts/test-generation.cjs
// What agents are told about generating, and what the user can change of it in the settings. The client asks nothing itself
// before a generation. The agent and the generation service are stand-ins, nothing is paid. BOHU_TEST_SHOT=<folder> keeps pictures, BOHU_TEST_THEME=dark.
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
  assert.match(told(), /<生成偏好>\n- 除非我在这次对话里已经指定了模型，否则先问我用哪个/, 'the default preferences')

  // The agent asks what there is to ask. Once it calls, the picture is made: no card of the client's own comes in between.
  tool({ requestId: 'horse-1', prompt, model: 'gpt-image-2', aspectRatio: '16:9', outputPath: '马.png' })
  assert.match(await result(), /gpt-image-2|success/); assert.equal(await card(), '')
  await until(() => requests.length === 1, 'sent'); assert.match(requests[0].body, /gpt-image-2/)
  await until(() => existsSync(join(root, '马.png')), 'the picture'); await shot('1-made')
  await finish('先到这里。')

  await run("document.querySelector('.open-settings').click()")
  await until(() => run("!!document.querySelector('.preferences')"), 'settings')
  await run("[...document.querySelectorAll('.preferences nav button,.preferences [role=tab]')].find(b=>/生成服务/.test(b.innerText)).click()")
  await until(() => run("!!document.querySelector('#media-wishes')?.value"), 'the preferences'); assert.ok(!(await run("document.querySelector('.preferences').innerText")).includes('生成前确认提示词'))
  // What the user writes about generating reaches a conversation that is already there, with its next message.
  const wishes = '#media-wishes', foot = "document.querySelector('.media-wishes-foot').innerText"
  assert.match(await run(`document.querySelector('${wishes}').value`), /^- 除非我在这次对话里/)
  const restore = "[...document.querySelectorAll('.media-wishes button')].find(b=>b.innerText==='恢复默认')"; assert.ok(await run(`${restore}.disabled`), 'nothing to restore yet'); await run(`document.querySelector('${wishes}').scrollIntoView({ block: 'center' })`); await shot('2-default')
  const save = "document.querySelector('.media-wishes button[type=submit]')", mine = '图片默认用 GPT Image 2，横版 16:9。', value = () => run(`document.querySelector('${wishes}').value`)
  assert.ok(await run(`${save}.disabled`), 'nothing to save yet')
  await type(wishes, mine); await until(async () => /修改还没有保存/.test(await run(foot)), 'unsaved')
  await run(`${save}.click()`); await until(async () => /已保存/.test(await run(foot)), 'saved'); await run(`document.querySelector('${wishes}').scrollIntoView({ block: 'center' })`); await shot('3-saved')
  await run(`${restore}.click()`); await until(async () => /已恢复默认/.test(await run(foot)) && (await value()).startsWith('- 除非我在这次对话里'), 'back to the default'); await run(`document.querySelector('${wishes}').scrollIntoView({ block: 'center' })`); await shot('5-restored')
  await run("[...document.querySelectorAll('.media-wishes button')].find(b=>b.innerText==='撤销').click()"); await until(async () => await value() === mine, 'the restoring undone'); await run(`${restore}.click()`); await until(async () => /已恢复默认/.test(await run(foot)))
  await type(wishes, mine); await run(`${save}.click()`); await until(async () => /已保存/.test(await run(foot)), 'saved again')
  // Not saved: leaving asks first, and what was not saved never counts.
  const dialog = "document.querySelector('.confirm-dialog')", other = "[...document.querySelectorAll('.preferences nav button')].find(b=>b.innerText.trim()==='Agent')", shut = "document.querySelector('.preferences header button')"
  await type(wishes, '写到一半'); await wait(1000)
  for (const leave of [other, shut]) {
    await run(`${leave}.click()`); await until(() => run(`!!${dialog}`), 'asks before leaving'); if (leave === shut) await shot('4-unsaved')
    await run(`[...${dialog}.querySelectorAll('button')].find(b=>b.innerText==='继续编辑').click()`); await until(() => run(`!${dialog}`)); assert.equal(await value(), '写到一半', 'still there')
  }
  const answer = text => run(`[...${dialog}.querySelectorAll('button')].find(b=>b.innerText===${JSON.stringify(text)}).click()`), gone = () => until(() => run("!document.querySelector('.preferences')"), 'closed')
  await run("document.querySelector('.preferences').dispatchEvent(new Event('cancel',{cancelable:true}))"); await until(() => run(`!!${dialog}`), 'Esc asks too'); await answer('不保存'); await gone()
  // Saved on the way out.
  await run("document.querySelector('.open-settings').click()"); await until(() => run("!!document.querySelector('.preferences')")); await run("[...document.querySelectorAll('.preferences nav button')].find(b=>/生成服务/.test(b.innerText)).click()"); await until(async () => await value() === mine, 'what was saved')
  await type(wishes, mine + '不用问我。'); await run(`${shut}.click()`); await until(() => run(`!!${dialog}`)); await answer('保存'); await gone()
  await say('再来一张')
  assert.match(told(), /<生成偏好>\n图片默认用 GPT Image 2，横版 16:9。不用问我。\n<\/生成偏好>/); assert.ok(!told().includes('除非我在这次对话里') && !told().includes('写到一半'))
  await finish('都好了。')
  console.log('PASS made without a card, default preferences, saved, restored, asked before unsaved changes go, told to the same conversation')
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
