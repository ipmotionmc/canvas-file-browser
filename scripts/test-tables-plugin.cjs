// BOHU_TABLES_PLUGIN=<folder with the .tgz of this system> node_modules/.bin/electron scripts/test-tables-plugin.cjs
// The real tables plugin, built in the repository of Xinghan (tools/bohu-plugin), from its signed list to a table on a phone.
const { app, nativeTheme, dialog, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync, execSync } = require('node:child_process')
const { createServer } = require('node:http')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, renameSync, rmSync, cpSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const from = process.env.BOHU_TABLES_PLUGIN, platform = process.platform + '-' + process.arch, archive = from && readdirSync(from).find((name) => name.endsWith('-' + platform + '.tgz'))
if (!archive) { console.error('BOHU_TABLES_PLUGIN needs a folder with the archive for ' + platform); process.exit(1) }
const version = archive.slice(0, -('-' + platform + '.tgz').length)
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-tables-'))), profile = join(tmp, 'profile'), first = join(tmp, '灯塔短片'), cdn = join(tmp, 'cdn'), home = join(tmp, 'home')
for (const dir of [profile, first, cdn, home]) mkdirSync(dir, { recursive: true })
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root: first }))
cpSync(join(from, archive), join(cdn, archive))
execFileSync('tar', ['xzf', join(cdn, archive), '-C', cdn])
const publicKey = execFileSync('node', ['--experimental-transform-types', '--import', './tests/register.mjs', '--input-type=module', '-e', `
  import { createHash, generateKeyPairSync, sign } from 'node:crypto'
  import { readFileSync, writeFileSync } from 'node:fs'
  const { contents } = await import('./src/main/plugins/store.ts'), { requiredPermissions, opensOf, lintManifest } = await import('./src/core/plugins.ts')
  const [cdn, archive, version, platform] = process.argv.slice(-4), data = readFileSync(cdn + '/' + archive), dir = cdn + '/xinghan', { digest, files } = await contents(dir)
  const { manifest, problems } = lintManifest(JSON.parse(readFileSync(dir + '/plugin.json', 'utf8')), (path) => files.has(path))
  if (!manifest || problems.length) throw Error(problems.join())
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const list = { kind: 'bohu-plugin', id: 'xinghan', serial: 1, releases: [{ version, app: '0.1.0', permissions: requiredPermissions(manifest), opens: opensOf(manifest), platforms: { [platform]: { size: data.length, sha256: createHash('sha256').update(data).digest('hex'), content: digest } } }] }
  writeFileSync(cdn + '/index.json', JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), privateKey).toString('base64') }))
  process.stdout.write(publicKey.export({ type: 'spki', format: 'pem' }))`, cdn, archive, version, platform], { cwd: join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const server = createServer((req, res) => { const file = join(cdn, req.url.split('?')[0].slice(1)); if (existsSync(file)) res.end(readFileSync(file)); else res.writeHead(404).end() })
app.setPath('userData', profile); app.setPath('sessionData', profile); app.setPath('documents', tmp); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = 'light'
process.env.HOME = process.env.USERPROFILE = home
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
  if (m.method === 'thread/start' || m.method === 'thread/resume') { tools ||= !!m.params.dynamicTools?.length || m.method === 'thread/resume'; if (m.params.threadId) threadId = m.params.threadId; if (m.params.dynamicTools?.length) put('thread.json', JSON.stringify(m.params)); return send({ id: m.id, result: { thread: { id: threadId }, model: 'test' } }) }
  if (m.method !== 'turn/start') return send({ id: m.id, result: { data: [] } })
  send({ id: m.id, result: { turn: { id: 'u1' } } })
  let said = '镜头表'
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

let step = 'start', phone
const said = []
/** The programs of this plugin that were started from this profile. */
const programs = () => process.platform === 'win32' ? [] : execSync('ps -axo pid=,command=').toString().split('\n').filter((line) => line.includes(join(profile, 'plugin-runtime')) && /\/bin\/[^/]+\/xinghan/.test(line)).map((line) => +line.trim().split(' ')[0])
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  web.on('console-message', (e) => { if (e.level === 'error' || /Content Security|Refused/.test(e.message)) said.push(e.message.slice(0, 300)) })
  const until = async (work, note, tries = 400) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([Promise.resolve().then(work).catch(() => false), wait(3000)])) return; await wait(50) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,800)') + '\npage: ' + await inside('document.body.innerText.slice(0,1200)')) }
  const shot = async (name, from = web) => { if (process.env.BOHU_TEST_SHOT) { await wait(900); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await from.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const click = async (selector) => { const e = selector.startsWith('(') ? selector : `document.querySelector(${JSON.stringify(selector)})`; await until(() => run(`!!(${e})`), step + ', then ' + selector); await run(`(${e}).click()`) }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim()===${JSON.stringify(text)}||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const page = (contents = web) => contents.mainFrame.framesInSubtree.find((f) => f !== contents.mainFrame && /\/ui\//.test(f.url))
  const inside = async (code, contents = web) => { const f = page(contents); return f && Promise.race([f.executeJavaScript(code).catch((e) => { step += ' [' + e.message + ']' }), wait(5000)]) }
  /** As the page does it: to its program, without knowing where that is. */
  const ask = (path, body) => inside(`fetch(bohu.server.url(${JSON.stringify(path)}),${JSON.stringify(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })}).then(async r=>({status:r.status,body:await r.json().catch(()=>null)}))`)
  const open = (name) => click(`([...document.querySelectorAll('.project-open')].find(b=>b.title.split('/').at(-1)===${JSON.stringify(name)}))`)
  let saves = []
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: saves.shift() })

  await until(() => run("!!document.querySelector('.open-project')"), 'sidebar')
  await click('.plugin-line .plugin-all')
  await click(named('.plugin-offer button', '安装'))
  await until(() => run("document.querySelector('.offer-consent')?.innerText.includes('运行本机程序')"), 'what it asks for')
  await shot('t1-consent')
  await click('.offer-consent button.primary')
  await until(() => run("!document.querySelector('.plugin-offer')&&!!document.querySelector('.open-project-more')"), 'installed')
  await shot('t2-installed')
  assert.deepEqual(programs(), [], 'nothing runs before there is a project')

  saves = [join(tmp, '拍摄排期')]
  await click(named('.plugin-center header button', '关闭'))
  const from = Date.now()
  await click('.open-project')
  await click('.canvas-menu [data-command^="of:"]'); await click('.canvas-menu [data-command="project:xinghan/base"]')
  await until(() => existsSync(join(tmp, '拍摄排期/拍摄排期.shing')), 'file')
  await until(() => inside("!!document.querySelector('canvas,[role=grid],.ag-root')"), 'table', 600)
  console.log('from the click to the table:', Date.now() - from, 'ms')
  assert.equal(programs().length, 1)
  await wait(1500)
  await shot('t3-table')
  console.log('page:', JSON.stringify(await inside('document.body.innerText.slice(0,500)')))
  const bar = () => run("[...document.querySelectorAll('.wb-tab-row [role=tab],.wb-tab-row .project-home')].map(b=>(b.matches('[aria-selected=true],[aria-current]')?'*':'')+b.innerText.trim()).join(' ')")
  assert.equal(await bar(), '全部表格 *表格 1')
  if (!await run("document.querySelector('.wb').classList.contains('view-split')")) await click('.wb-open-chat')
  await until(() => run("!!document.querySelector('.agent-choice')"), 'agent')

  // A conversation that makes a table and fills it.
  const tool = async (name, args) => {
    rmSync(join(tmp, 'answer'), { force: true })
    writeFileSync(join(tmp, '.ask'), JSON.stringify({ tool: 'xinghan_' + name, args })); renameSync(join(tmp, '.ask'), join(tmp, 'ask'))
    return { result: async () => { for (let n = 0; n < 600 && !existsSync(join(tmp, 'answer')); n++) await wait(50); const { success, contentItems } = JSON.parse(readFileSync(join(tmp, 'answer'), 'utf8')), text = contentItems.map((c) => c.text).join(''); let value = text; try { value = JSON.parse(text) } catch { /* Words. */ } return { success, value } } }
  }
  const use = async (name, args) => { step = 'tool ' + name; const { success, value } = await (await tool(name, args)).result(); assert.ok(success, name + ': ' + JSON.stringify(value)); return value }
  const say = async (text) => {
    await until(() => run("!!document.querySelector('#agent-prompt')&&!document.querySelector('.agent-send.stop')"), 'composer')
    rmSync(join(tmp, 'prompt.txt'), { force: true })
    await run(`(e=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector('#agent-prompt'))`)
    await until(() => run("(b=>!!b&&!b.disabled)(document.querySelector('.agent-send[type=submit]'))"), 'ready to send')
    await run("document.querySelector('.agent-send[type=submit]').click()")
    await until(() => existsSync(join(tmp, 'prompt.txt')), 'turn began')
    return readFileSync(join(tmp, 'prompt.txt'), 'utf8')
  }
  const finish = async (text) => { writeFileSync(join(tmp, '.ask'), JSON.stringify({ end: text })); renameSync(join(tmp, '.ask'), join(tmp, 'ask')); await until(() => run("!document.querySelector('.agent-send.stop')&&document.querySelector('.agent-messages').innerText.includes(" + JSON.stringify(text) + ")"), 'turn is over') }
  const table = '镜头表', shots = [['港口清晨', '港口', '2027-01-06', '已拍', '摄影一组'], ['灯塔远景', '灯塔外', '2027-01-06', '已拍', '航拍组'], ['旋梯跟拍', '灯塔内', '2027-01-07', '待拍', '摄影二组'], ['守塔人出门', '灯塔外', '2027-01-08', '待拍', '摄影一组'], ['礁石上的信', '灯塔外', '2027-01-08', '待拍', '摄影一组'], ['海风吹灯', '灯塔外', '2027-01-08', '待拍', '摄影二组'], ['海鸟空镜', '港口', '2027-01-09', '已取消', '航拍组'], ['值班室对话', '棚内', '2027-01-10', '待拍', '摄影二组'], ['抽屉特写', '棚内', '2027-01-10', '待拍', '摄影二组'], ['夜里点灯', '灯塔内', '2027-01-12', '待拍', '摄影一组'], ['礁石延时', '灯塔外', '2027-01-12', '已取消', '航拍组'], ['归航', '港口', '2027-01-12', '待拍', '航拍组']]
  await say('建一张镜头表，把这一周的镜头排进去')
  const thread = JSON.parse(readFileSync(join(tmp, 'thread.json'), 'utf8'))
  assert.ok(thread.developerInstructions.includes('.shing') && thread.dynamicTools.some((t) => t.name === 'xinghan_update_rows') && !thread.dynamicTools.some((t) => /^canvas_/.test(t.name)), 'what the agent is told')
  await use('list_tables', {})
  await use('add_table', { name: table, fields: [{ name: '镜头', type: 'text' }, { name: '场地', type: 'single_select', options: ['港口', '灯塔外', '灯塔内', '棚内'] }, { name: '拍摄日期', type: 'date' }, { name: '状态', type: 'single_select', options: ['待拍', '待确认', '已拍', '已取消'] }, { name: '负责', type: 'single_select', options: ['摄影一组', '摄影二组', '航拍组'] }] })
  await use('add_rows', { table, rows: shots.map(([镜头, 场地, 拍摄日期, 状态, 负责]) => ({ 镜头, 场地, 拍摄日期, 状态, 负责 })) })
  await finish('镜头表建好了，排了 12 个镜头。')
  await click('.project-change-tab, .project-home')
  await wait(500)
  if (!(await bar()).includes('*' + table)) { await click('.project-home'); await until(() => inside("document.body.innerText.includes('镜头表')"), 'all tables'); await wait(400); await shot('t4-home'); await inside("(document.querySelector('button[title=镜头表]').click(),1)") }
  await until(async () => (await bar()).includes('*' + table), 'its tab')
  await until(() => inside("!!document.querySelector('canvas,[role=grid],.ag-root')"), 'its rows')
  await wait(1500); await shot('t4-split')
  console.log('width of the page:', await inside('innerWidth'))
  const find = async (filter) => (await use('query_rows', { table, filter })).rows

  // What is selected goes with the message.
  // The window stays hidden, so the page is touched from the inside. Rows 4 to 6 by their numbers.
  const press = (x, y, shift) => inside(`(()=>{const e=document.elementFromPoint(${x},${y}),o={bubbles:true,cancelable:true,composed:true,clientX:${x},clientY:${y},button:0,shiftKey:${shift},pointerId:1,isPrimary:true,pointerType:'mouse',view:window};for(const [t,b] of [['move',0],['down',1],['up',0]]){e.dispatchEvent(new PointerEvent('pointer'+t,{...o,buttons:b}));e.dispatchEvent(new MouseEvent('mouse'+t,{...o,buttons:b}))}e.dispatchEvent(new MouseEvent('click',o));return e.tagName+'.'+e.className})()`)
  for (const y of [186, 226, 266]) { await press(32, y, false); await wait(200) }
  await wait(600); await shot('t4-selected')
  assert.equal(await run("document.querySelector('.agent-context')?.innerText.trim()"), '已选 3 行')

  // Moves three of them. The open table shows it at once.
  const told = await say('8 号有雨，把选中的三条挪到 12 号，状态改成待确认')
  assert.match(told, /已选 3 行[\s\S]*守塔人出门[\s\S]*海风吹灯/, 'what is selected in front of the user')
  const wet = await find([{ field: '拍摄日期', op: '=', value: '2027-01-08' }])
  assert.equal(wet.length, 3)
  await use('update_rows', { table, ids: wet.map((r) => r.id), values: { 拍摄日期: '2027-01-12', 状态: '待确认' } })
  await wait(500); await shot('t5-changed')
  await finish('改好了。12 号现在排了 5 条：灯塔 4 条，港口 1 条，当天要转一次场。')
  await shot('t5-done')
  const undo = (text) => `[...document.querySelectorAll('.project-change')].at(-1).querySelector(':scope>button')`
  await run(undo() + '.click()')
  await until(() => run("!!document.querySelector('.project-change[data-undone]')"), 'undone')
  await wait(600); await shot('t5-undone')
  await run(undo() + '.click()')
  await until(() => run("!document.querySelector('.project-change[data-undone]')"), 'and back')

  // Asks before it deletes.
  await say('把已取消的镜头删掉')
  const off = await find([{ field: '状态', op: '=', value: '已取消' }])
  const asked = await tool('delete_rows', { table, ids: off.map((r) => r.id) })
  await until(() => run("!!document.querySelector('.agent-request')"), 'asked')
  assert.match(await run("document.querySelector('.agent-request').innerText"), /海鸟空镜[\s\S]*礁石延时/)
  await shot('t5-asks')
  await click(named('.agent-request button', '删除 2 行'))
  assert.ok((await asked.result()).success)
  await finish('删掉了，镜头表还有 10 行。')
  assert.equal((await run("document.querySelectorAll('.project-change').length")), 3)

  // A file of its own beside the tables.
  await say('写一份 1 月 12 日的通告单')
  assert.equal((await find([{ field: '拍摄日期', op: '=', value: '2027-01-12' }])).length, 5)
  writeFileSync(join(tmp, '拍摄排期/1月12日通告单.md'), '# 1 月 12 日通告单\n\n## 灯塔\n\n守塔人出门、礁石上的信、海风吹灯、夜里点灯\n\n## 港口\n\n归航，提前约船\n')
  await finish('写好了，放在项目文件夹里。')
  await click('.result-files .result-main')
  await until(async () => /\*1月12日通告单/.test(await bar()), 'the file in a tab')
  await shot('t5-file')
  await click('.project-home')
  await until(() => inside("document.body.innerText.includes('镜头表')"), 'all tables')
  await wait(600); await shot('t5-home')
  await click(named('.wb-file-tabs [role=tab]', table))
  await wait(400)

  const mine = (await ask('bohu/open', {})).body.id, rows = async (id) => { const { status, body } = await ask('v1/ai/projects/' + id + '/tables'); if (status !== 200) return status; const first = (body.tables ?? body)[0]; return { table: first.id ?? first.nodeId, all: (await ask('v1/ai/projects/' + id + '/tables/' + (first.id ?? first.nodeId) + '/rows')).body } }
  const before = await rows(mine), size = (r) => (r.all.rows ?? r.all.records ?? r.all).length
  const added = await ask('v1/ai/projects/' + mine + '/tables/' + before.table + '/rows', { data: {} })
  assert.ok(added.status < 300, JSON.stringify(added))
  assert.equal(size(await rows(mine)), size(before) + 1)

  // A second project in the same program, which cannot be reached from the first.
  saves = [join(tmp, '报价')]
  await click('.open-project')
  await click('.canvas-menu [data-command^="of:"]'); await click('.canvas-menu [data-command="project:xinghan/base"]')
  await until(() => existsSync(join(tmp, '报价/报价.shing')), 'second file')
  await until(() => inside("!!document.querySelector('canvas,[role=grid],.ag-root')"), 'second table', 600)
  assert.equal(programs().length, 1, 'one program for all')
  assert.notEqual((await ask('bohu/open', {})).body.id, mine)
  assert.equal(await rows(mine), 403, 'the page of one project does not reach another')
  await open('拍摄排期')
  await until(() => inside("!!document.querySelector('canvas,[role=grid],.ag-root')"), 'first again', 600)

  // Dark, and in English.
  await run(`localStorage.setItem('workbench.preferences.v1',JSON.stringify({theme:'dark',language:'en'}));dispatchEvent(new StorageEvent('storage',{key:'workbench.preferences.v1'}))`)
  await wait(1500); await shot('t5-dark')
  await run(`localStorage.setItem('workbench.preferences.v1',JSON.stringify({theme:'light',language:'zh-CN'}));dispatchEvent(new StorageEvent('storage',{key:'workbench.preferences.v1'}))`)

  // On a phone.
  await run('window.desktop.phone.enable(true)')
  let link
  await until(async () => (link = (await run('window.desktop.phone.status()')).link), 'address for the phone')
  phone = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { partition: 'phone', backgroundThrottling: false } })
  const there = phone.webContents, onPhone = (code) => there.executeJavaScript(code)
  there.on('console-message', (e) => { if (e.level === 'error' || /Content Security|Refused/.test(e.message)) said.push('phone: ' + e.message.slice(0, 300)) })
  there.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1')
  await there.loadURL('about:blank'); there.debugger.attach('1.3')
  await there.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  void there.loadURL(link).catch(() => {})
  await until(async () => (await run('window.desktop.phone.status()')).requests.length, 'pairing')
  await run("window.desktop.phone.status().then(s=>window.desktop.phone.answer(s.requests[0].id,true))")
  await until(() => onPhone("!!document.querySelector('.phone-tabs')"), 'phone')
  await onPhone("document.querySelector('.phone-tabs [data-tab=canvas]').click()")
  await until(() => inside("document.body.innerText.trim().length>20", there), 'the table on the phone', 600)
  await wait(2000); await shot('t6-phone', there)
  phone.destroy()

  // The window comes back, and so does the table.
  await run('window.old=1;location.reload()')
  await until(async () => await run('window.old===undefined') && run("!!document.querySelector('.project-page iframe')"), 'the window again')
  await until(() => inside("!!document.querySelector('canvas,[role=grid],.ag-root')"), 'after a reload', 600)
  assert.equal(size(await rows(mine)), size(before) + 1, 'what was written is still there')
  if (process.env.BOHU_TEST_HOLD) { console.log('HOLD', process.pid, programs().join()); await wait(60_000) }
  assert.ok(!existsSync(join(home, 'xinghan')), 'nothing beside the profile and the projects')
  console.log('home:', readdirSync(home).join(' ') || '(empty)', '| project:', readdirSync(join(tmp, '拍摄排期')).join(' '))
  console.log('said:', JSON.stringify([...new Set(said)].slice(0, 12), null, 1))
  console.log('PASS installed, created, tabs, conversation, change, undo, question, file, two projects, dark, phone, reload')
}
const fail = (error) => { console.error('FAIL at: ' + step, error, [...new Set(said)].slice(0, 12)); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 360000)
app.on('quit', () => {
  const left = programs()
  console.log('left after the end:', left.length)
  for (const pid of left) try { process.kill(pid) } catch { /* Gone meanwhile. */ }
  rmSync(tmp, { recursive: true, force: true })
})
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.setSize(1440, 900)
  win.webContents.setBackgroundThrottling(false)
  // An ordinary end, so the program is told to put its things away.
  win.webContents.once('did-finish-load', () => test(win).then(() => app.quit(), fail))
})
server.listen(0, '127.0.0.1', () => {
  process.env.BOHU_PLUGIN_OFFERS = JSON.stringify([{ id: 'xinghan', name: '星汉多维表格', about: '像数据库一样管理内容的表格：多种字段、视图、筛选、公式和关联。', color: '#2f7cf6', icon: readFileSync(join(cdn, 'xinghan/icon.svg'), 'utf8'), origin: `http://127.0.0.1:${server.address().port}/`, publicKey }])
  require('../out/main/index.js')
})
