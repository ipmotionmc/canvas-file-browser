// BOHU_TABLES_PLUGIN=<folder of the plugin, built with --cloud> BOHU_CLOUD_USER=<email> BOHU_CLOUD_PASSWORD=<password> node_modules/.bin/electron scripts/test-tables-cloud.cjs
// The real tables plugin on a cloud project: the real sign-in page of Xinghan in a window that stands in for the browser,
// choosing a project, tables, the tools of a conversation, another plugin, and signing out somewhere else. It needs a
// server of Xinghan on this computer with an account for trying things out, never the one people use, and one whose
// access tokens last little more than a minute (accessTTL in pkg/userauth/jwt.go), or it waits a quarter of an hour to be signed out.
const { app, dialog, nativeTheme, shell, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { BOHU_TABLES_PLUGIN: from, BOHU_CLOUD_USER: email, BOHU_CLOUD_PASSWORD: password } = process.env
if (!from || !email || !password) { console.error('BOHU_TABLES_PLUGIN, BOHU_CLOUD_USER and BOHU_CLOUD_PASSWORD are needed'); process.exit(1) }
const manifest = JSON.parse(readFileSync(join(from, 'plugin.json'), 'utf8')), origin = manifest.signIn[0]
if (new URL(origin).hostname !== '127.0.0.1') { console.error('Only with a server on this computer'); process.exit(1) }
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-cloud-'))), profile = join(tmp, 'profile'), root = join(tmp, '项目'), plugins = join(profile, 'plugins'), home = join(tmp, 'home')
for (const dir of [root, home, join(plugins, 'crm')]) mkdirSync(dir, { recursive: true })
cpSync(from, join(plugins, 'xinghan'), { recursive: true })
// Another plugin that keeps its data there, with what its interface describes.
writeFileSync(join(plugins, 'crm/plugin.json'), JSON.stringify({ id: 'crm', name: '客户跟进', version: '0.1.0', api: 1, app: { entry: 'index.html' }, uses: ['xinghan'] }))
writeFileSync(join(plugins, 'crm/index.html'), `<!doctype html><meta charset="utf-8"><script src="bohu.js"></script><body><p id="out"></p><script>
bohu.ready.then(async () => { try {
  const db = await bohu.use('xinghan'), call = async (m, p, b) => { const r = await fetch(db.url(p), { method: m, headers: { 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) }), d = await r.json(); if (!r.ok) throw Error(d.error.message); return d }
  const project = await call('POST', 'bohu/open'), { tables } = await call('GET', 'v1/ai/projects/' + project.id + '/tables'), { members } = await call('GET', 'v1/ai/projects/' + project.id + '/lan-members')
  document.getElementById('out').textContent = [project.name, tables.map(t => t.name).join('、'), members.length].join(' | ')
} catch (e) { document.getElementById('out').textContent = '错误：' + e.message } })</script>`)
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
app.setPath('userData', profile); app.setPath('sessionData', profile); app.setPath('documents', tmp); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = process.env.BOHU_TEST_THEME || 'light'
process.env.HOME = process.env.USERPROFILE = home

let step = 'start', browser, visited = 0
const said = []
/** The browser of the user. It stays signed in to the website, as theirs would. */
shell.openExternal = async (url) => {
  visited++
  browser ??= new BrowserWindow({ show: false, width: 1100, height: 760, webPreferences: { partition: 'browser', backgroundThrottling: false } })
  await browser.loadURL('about:blank')
  void browser.loadURL(url).catch(() => {})
}
async function test(win) {
  const web = win.webContents, run = (code, contents = web) => contents.executeJavaScript(code)
  web.on('console-message', (e) => { if (e.level === 'error' || /Content Security|Refused/.test(e.message)) said.push(e.message.slice(0, 300)) })
  const until = async (work, note, tries = 400) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([Promise.resolve().then(work).catch(() => false), wait(3000)])) return; await wait(50) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,500)') + '\npage: ' + await page('document.body.innerText.slice(0,600)').catch(() => '') + '\nbrowser: ' + await (browser ? run('location.href+" "+document.body.innerText.slice(0,500)', browser.webContents).catch(() => '') : '')) }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim().startsWith(${JSON.stringify(text)})||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const click = async (scope, text, on = run) => { await until(() => on(`!!${named(scope, text)}`), step + ', then ' + text); await on(named(scope, text) + '.click()') }
  const page = async (code) => web.mainFrame.framesInSubtree.filter((f) => f !== web.mainFrame && /\/ui\//.test(f.url)).at(-1)?.executeJavaScript(code)
  const site = (code) => run(code, browser.webContents)
  const shot = async (name, contents = web) => { if (process.env.BOHU_TEST_SHOT) { await wait(900); writeFileSync(join(process.env.BOHU_TEST_SHOT, `cloud-${process.env.BOHU_TEST_THEME || 'light'}-${name}.png`), (await contents.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const enable = (key) => run(`window.desktop.plugins.list().then(l=>{const p=l.find(p=>p.key===${JSON.stringify(key)});return window.desktop.plugins.enable(p.key,true,p.permissions,{opens:p.opens})}).then(()=>1)`)
  const fill = (selector, text) => site(`(i=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(text)});i.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector(${JSON.stringify(selector)}))`)
  await until(() => run("!!document.querySelector('.plugin-line')"), 'client')
  await run("document.querySelector('.guide-close,.guide button[aria-label=关闭]')?.click()")
  await enable('user:xinghan')
  await until(() => run("window.desktop.plugins.projectKinds().then(k=>k.length===2)"), 'both kinds')
  await click('button', '新建项目')
  await until(() => run("!!document.querySelector('.canvas-menu')"), 'menu'); await run("document.querySelector('.canvas-menu [data-command^=\"of:\"]')?.click()"); await shot('1-menu')
  // A menu goes away when somebody uses another window meanwhile, so it is asked for again.
  await until(() => run(`(b=>b?(b.click(),true):((document.querySelector('.canvas-menu [data-command^="of:"]')||document.querySelector('.open-project')).click(),false))(${named('.canvas-menu [role=menuitem]', '选择或新建云端表格')})`), 'cloud')
  await until(() => page("[...document.querySelectorAll('button')].some(b=>b.textContent==='用浏览器登录')"), 'signed out'); await shot('2-signed-out')

  // The real page of Xinghan, in the browser.
  await click('button', '用浏览器登录', page)
  await until(() => run("!!document.querySelector('.login-dialog input')?.value"), 'waiting'); await shot('3-waiting')
  await until(() => site("!!document.querySelector('input[type=password], input[type=email], input')"), 'the website'); await shot('4-website', browser.webContents)
  if (await site("!document.querySelector('input[type=password]')")) await site("[...document.querySelectorAll('button,a')].find(b=>/密码/.test(b.textContent))?.click()")
  await until(() => site("!!document.querySelector('input[type=password]')"), 'password')
  await fill('input[type=email], input:not([type=password])', email); await fill('input[type=password]', password)
  await site("document.querySelector('form').requestSubmit()")
  await until(() => site("[...document.querySelectorAll('button')].some(b=>/允许|授权|同意/.test(b.textContent))"), 'asked to allow'); await shot('5-allow', browser.webContents)
  await site("[...document.querySelectorAll('button')].find(b=>/允许|授权|同意/.test(b.textContent)).click()")
  await until(() => site("document.body.innerText.includes('已登录')"), 'back'); await shot('6-back', browser.webContents)
  await until(() => page("document.querySelectorAll('.row').length>0"), 'projects'); await shot('7-projects')
  assert.match(await page('document.body.innerText'), new RegExp(email))

  // A new one, made in the cloud first. Its place on the disk comes after that.
  const name = '拍摄排期 ' + Date.now().toString(36)
  let offered = ''
  dialog.showSaveDialog = async (_, o) => { offered = o.defaultPath; return { canceled: false, filePath: join(tmp, '拍摄排期') } }
  await click('.row', '新建云端项目', page)
  await page(`(i=>{i.value=${JSON.stringify(name)};i.form.requestSubmit()})(document.querySelector('form input'))`)
  await until(() => run("!document.querySelector('.pick-dialog')&&!!document.querySelector('.project-page')"), 'the project opens')
  assert.ok(offered.endsWith(name))
  const link = JSON.parse(readFileSync(join(tmp, '拍摄排期/拍摄排期.shingcloud'), 'utf8'))
  assert.deepEqual([link.name, Object.keys(link).sort()], [name, ['name', 'project', 'site', 'version']], 'nothing secret in it')
  await until(() => page("!!document.querySelector('canvas')&&document.body.innerText.includes('默认视图')"), 'the table', 800); await wait(1500); await shot('8-table')
  // A cell changed by hand. The page writes over its socket, and somebody else reads it from the website.
  const auth = async () => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await (await fetch(origin + '/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json()).accessToken })
  const elsewhere = await auth(), read = async () => { const at = origin + '/v1/ai/projects/' + link.project + '/tables', { tables } = await (await fetch(at, { headers: elsewhere })).json(); return JSON.stringify(await (await fetch(at + '/' + tables[0].id + '/engine/query', { method: 'POST', headers: elsewhere, body: '{}' })).json()) }
  const { x, y } = await run("(b=>({x:b.x,y:b.y}))([...document.querySelectorAll('.project-page iframe')].at(-1).getBoundingClientRect())"), inside = await page("(b=>({x:b.x,y:b.y}))(document.querySelector('canvas').getBoundingClientRect())")
  const point = { x: Math.round(x + inside.x + 110), y: Math.round(y + inside.y + 100) }
  // Real input, which also reaches a page in a process of its own.
  web.debugger.attach('1.3')
  const send = (method, params) => web.debugger.sendCommand('Input.' + method, params), focused = { enabled: true }
  web.debugger.on('message', (_e, method, { sessionId }) => { if (method === 'Target.attachedToTarget') void web.debugger.sendCommand('Emulation.setFocusEmulationEnabled', focused, sessionId).catch(() => {}) })
  await web.debugger.sendCommand('Emulation.setFocusEmulationEnabled', focused)
  await web.debugger.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }); await wait(300)
  await send('dispatchMouseEvent', { type: 'mouseMoved', ...point })
  for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await send('dispatchMouseEvent', { type, ...point, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount })
  await until(() => page("/INPUT|TEXTAREA/.test(document.activeElement?.tagName)||document.activeElement?.isContentEditable"), 'editing')
  await send('insertText', { text: '在唐伯虎里改的' }); await wait(200)
  for (const type of ['rawKeyDown', 'keyUp']) await send('dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await until(async () => (await read()).includes('在唐伯虎里改的'), 'written to the cloud')
  web.debugger.detach()
  await click('.project-home', '全部表格')
  await until(() => page("document.body.innerText.includes('示例任务表')&&/24 行/.test(document.body.innerText)"), 'all tables'); await wait(1500); await shot('9-tables')

  // The tools of a conversation, through the client. What they change is there for the open page.
  const headers = "{ 'Content-Type': 'application/json' }"
  const project = await page(`fetch(bohu.server.url('bohu/open'),{method:'POST'}).then(r=>r.json())`)
  assert.deepEqual([project.id, project.name, project.cloud.account], [link.project, name, email])
  const table = (await page(`fetch(bohu.server.url('bohu/tables'),{method:'POST'}).then(r=>r.json())`)).tables, id = Object.keys(table)[0]
  assert.ok(table[id].rows > 0)
  const tool = (what, input) => page(`fetch(bohu.server.url('bohu/agent/${what}'),{method:'POST',headers:${headers},body:JSON.stringify({input:${JSON.stringify(input)}})}).then(async r=>({status:r.status,...await r.json()}))`)
  const listed = await tool('list_tables', {})
  assert.equal(listed.status, 200, JSON.stringify(listed)); assert.equal(listed.value.tables[0].id, id)
  const described = await tool('describe_table', { table: id }), title = described.value.fields.find((f) => f.type === 'text').name
  const added = await tool('add_rows', { table: id, rows: [{ [title]: 'Agent 加的一行' }] })
  assert.ok(added.change, JSON.stringify(added))
  await until(async () => (await page(`fetch(bohu.server.url('bohu/tables'),{method:'POST'}).then(r=>r.json())`)).tables[id].rows === table[id].rows + 1, 'one more row')
  await shot('10-agent')
  const undone = await page(`fetch(bohu.server.url('bohu/agent/undo'),{method:'POST',body:JSON.stringify({id:${JSON.stringify(added.change.id)}})}).then(r=>r.status)`)
  assert.equal(undone, 200)
  // Written by the page over the socket, read back over HTTP.
  assert.ok(!said.some((t) => /WebSocket/.test(t)), said.join('\n'))

  // Another plugin on the same project.
  await enable('user:crm')
  await run("document.querySelector('.plugin-fold[aria-expanded=false]')?.click()")
  await click('.plugin-items button', '客户跟进')
  await until(() => run("document.querySelectorAll('.use-dialog li').length>=3"), 'where its data goes'); await shot('11-where')
  await click('.use-dialog li button', '拍摄排期')
  await until(async () => (await page("document.getElementById('out')?.textContent")).startsWith(name + ' | 示例任务表'), 'the other plugin'); await shot('12-plugin')

  // Signed out somewhere else: said in the page, and one click brings it back, since the browser still knows the user.
  const projects = () => run("document.querySelector('.project-page')&&!document.querySelector('.project-page').hidden")
  await click('.plugin-app header button', '关闭')
  await until(async () => await projects() && await page("!!document.querySelector('.xh-app-root')"), 'back in the project')
  const again = await auth()
  const { sessions } = await (await fetch(origin + '/v1/auth/sessions', { headers: again })).json(), mine = sessions.filter((s) => /唐伯虎/.test(JSON.stringify(s)))
  assert.ok(mine.length >= 1, JSON.stringify(sessions))
  for (const s of mine) await fetch(origin + '/v1/auth/sessions/revoke', { method: 'POST', headers: again, body: JSON.stringify({ sid: s.sid }) })
  // The page asks for the counts by itself, so this shows once the last token has run out.
  await until(() => page("document.body.innerText.includes('登录已失效')"), 'told', 20_000); await shot('13-expired')
  const before = visited
  await click('[role=alert] button', '重新登录', page)
  await until(() => visited > before && site("[...document.querySelectorAll('button')].some(b=>/允许|授权|同意/.test(b.textContent))"), 'only to allow')
  await site("[...document.querySelectorAll('button')].find(b=>/允许|授权|同意/.test(b.textContent)).click()")
  await until(async () => !(await page("document.body.innerText")).includes('登录已失效') && await page("document.body.innerText.length>20"), 'signed in again', 800)
  await until(() => page(`fetch(bohu.server.url('bohu/tables'),{method:'POST'}).then(r=>r.status===200)`), 'and working'); await shot('14-again')
  assert.ok(!existsSync(join(home, 'xinghan')), 'nothing beside the profile')
  if (said.length) console.log('console:\n' + [...new Set(said)].join('\n'))
  console.log('PASS menu, sign in, allow, projects, new, tables, tools, undo, other plugin, signed out elsewhere, again')
}
const fail = async (error) => { console.error('FAIL at: ' + step, error); if (said.length) console.error([...new Set(said)].join('\n')); if (process.env.BOHU_TEST_SHOT) for (const [n, w] of [['client', BrowserWindow.getAllWindows().find((w) => w !== browser)], ['browser', browser]]) if (w) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'cloud-fail-' + n + '.png'), (await w.webContents.capturePage(undefined, { stayHidden: true })).toPNG()); app.exit(1) }
setTimeout(() => void fail(Error('Test timed out')), 20 * 60_000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setSize(1440, 900)
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => { browser?.destroy(); app.quit() }, fail))
})
require('../out/main/index.js')
