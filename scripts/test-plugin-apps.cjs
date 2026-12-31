// npm run build && node_modules/.bin/electron scripts/test-plugin-apps.cjs
// Pages of their own, which belong to no project: found, agreed to, opened, kept, written by an agent and used on a phone.
// A deterministic Codex app-server replaces the model; windows, sandboxed pages, processes and the phone's server are real.
const { app, nativeTheme, BrowserWindow, webContents } = require('electron')
const assert = require('node:assert/strict')
const { cpSync, mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-apps-')))
const profile = join(tmp, 'profile'), root = join(tmp, '海岛日记'), own = join(profile, 'plugins'), data = join(profile, 'plugin-data/user.shifts/files')
mkdirSync(own, { recursive: true }); mkdirSync(root); mkdirSync(join(tmp, '灯塔短片'))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root: join(tmp, '灯塔短片') }))
require('./own-plugins.cjs').install(tmp, profile)
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
// The pictures of the website come from here.
nativeTheme.themeSource = 'light'
process.env.PATH = tmp + delimiter + process.env.PATH
// Source folders go into the home folder, which must not be the real one here.
process.env.HOME = process.env.USERPROFILE = tmp
const log = join(tmp, 'log.json')
writeFileSync(join(tmp, 'codex'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 99.0.0'); process.exit(0) }
const fs = require('node:fs'), path = require('node:path')
const send = data => console.log(JSON.stringify(data)), answers = new Map(), seen = {}
let next = 100
const tool = (tool, args) => new Promise(done => { const id = next++; answers.set(id, done); send({ id, method: 'item/tool/call', params: { threadId: 't', turnId: 'u', callId: 'c' + id, tool, arguments: args } }) })
async function work(cwd) {
  if (seen.tools.includes('plugin_new')) seen.offer = await tool('plugin_new', { name: '番茄钟', wish: '二十五分钟专注，五分钟休息', folder: 'pomodoro' })
  else {
    const page = script => '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="bohu.css"><style>h1{padding:40px}</style><h1 id="t">番茄钟</h1><p id="out"></p><script src="bohu.js"></script><script>' + script + '</script>'
    seen.guide = await tool('plugin_guide', { topic: 'look' })
    fs.writeFileSync(path.join(cwd, 'plugin/ui/index.html'), page('bohu.ready.then(() => brokenName())'))
    seen.first = await tool('plugin_check', {})
    fs.writeFileSync(path.join(cwd, 'plugin/ui/index.html'), page("bohu.ready.then(async () => { await bohu.storage.set('n', 25); out.textContent = '剩余 ' + await bohu.storage.get('n') + ' 分钟' })"))
    seen.second = await tool('plugin_check', {})
    // It looks for itself, in the browser that is there already.
    const url = /http:\\/\\/127\\.0\\.0\\.1:\\d+\\/[a-f0-9]{24}\\//.exec(seen.instructions)[0]
    seen.opened = await tool('workspace_browser', { action: 'open', url })
    seen.wait = await tool('workspace_browser', { action: 'wait', text: '剩余 25 分钟', ms: 8000 })
    seen.picture = await tool('workspace_browser', { action: 'screenshot' })
    seen.phone = await tool('workspace_browser', { action: 'viewport', width: 375, height: 812 })
    seen.logs = await tool('workspace_browser', { action: 'logs' })
    seen.close = await tool('workspace_browser', { action: 'close' })
  }
  fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(seen))
  send({ method: 'item/completed', params: { threadId: 't', item: { type: 'agentMessage', id: 'm', text: seen.offer ? '请确认表单。' : '番茄钟写好了。' } } })
  send({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'u', status: 'completed' } } })
}
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params, result } = JSON.parse(line)
  if (!method) return answers.get(id)?.(result)
  if (id === undefined) return
  if (method === 'thread/start') { seen.tools = (params.dynamicTools ?? []).map(t => t.name); seen.instructions = params.developerInstructions; send({ id, result: { thread: { id: 't' }, model: 'test' } }) }
  else if (method === 'turn/start') { seen.cwd = params.cwd; seen.writable = params.sandboxPolicy.writableRoots; send({ id, result: { turn: { id: 'u' } } }); if (seen.tools.length) void work(params.cwd)
    // Asked for a title. It has no tools and nothing to write.
    else send({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'u', status: 'completed' } } }) }
  else send({ id, result: method === 'model/list' ? { data: [] } : {} })
})
`, { mode: 0o700 })
const phoneAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1'

let step = 'start', phone
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note) => { step = note; for (let n = 0; n < 300; n++) { if (await Promise.race([Promise.resolve().then(work).catch(() => false), wait(3000)])) return; await wait(50) } throw Error('Timeout: ' + note + '\n' + await run('document.body.innerText.slice(0,1500)') + '\nphone: ' + await phone?.webContents.executeJavaScript('document.body.innerText.slice(0,700)').catch(() => '')) }
  const shot = async (name, from = web) => { if (process.env.BOHU_TEST_SHOT) { await wait(600); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await from.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const press = (selector) => run(`(e=>{if(!e)throw Error('nothing to click: '+${JSON.stringify(selector)});e.click()})(${selector.startsWith('(') ? selector : `document.querySelector(${JSON.stringify(selector)})`})`)
  /** Waits for what is drawn a moment later, such as after a reload. */
  const click = async (selector) => { const e = selector.startsWith('(') ? selector : `document.querySelector(${JSON.stringify(selector)})`; await until(() => run(`!!(${e})`), step + ', then ' + selector); await press(selector) }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim()===${JSON.stringify(text)}||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const fill = (selector, text) => run(`((e)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector(${JSON.stringify(selector)}))`)
  /** The visible page with this in its text. */
  const inside = async (code, contents = web) => { for (const f of contents.mainFrame.framesInSubtree) if (f !== contents.mainFrame && /\/ui\//.test(f.url)) { const v = await Promise.race([f.executeJavaScript(code).catch(() => undefined), wait(800)]); if (v) return v } }

  // Nothing is installed. The row unfolds, and offers to write one.
  await until(() => run("!!document.querySelector('.plugin-line .plugin-fold')"), 'sidebar')
  assert.equal(await run("!!document.querySelector('.plugin-items')"), false)
  assert.match(readFileSync(join(own, 'README.md'), 'utf8'), /plugin\.json/)

  // A folder put there by anything at all is found while the client runs, and asks before it does something.
  cpSync(join(__dirname, '../tests/fixtures/shifts'), join(own, 'shifts'), { recursive: true })
  await until(() => run("[...document.querySelectorAll('.plugin-items button')].some(b=>b.innerText.includes('拍摄通告')&&b.innerText.includes('待确认'))"), 'found')
  await wait(400)
  assert.ok(!existsSync(data), 'it has not run')
  await click('.plugin-items button')
  await until(() => run("document.querySelector('.plugin-gate')?.innerText.includes('一直在后台运行')"), 'permissions')
  await shot('1-gate')
  await click('.plugin-gate button.primary')
  await until(() => inside("document.querySelector('#next strong').textContent==='还没有安排'"), 'opened')
  await until(() => run("!!document.querySelector('.plugin-items button i[role=img]')"), 'running mark')
  assert.ok(await run("getComputedStyle(document.querySelector('.wb-space')).display==='none' && document.querySelector('.plugin-items button').getAttribute('aria-current')==='true'"))
  // Used, saved, and answered by its process.
  const at = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 16)
  await inside(`(f=>{f[0].value='${at}';f[1].value='灯塔北侧码头';f.requestSubmit();return 1})(document.querySelector('form'))`)
  await until(() => inside("document.querySelector('#next strong').textContent.includes('灯塔北侧码头')"), 'saved')
  assert.equal(JSON.parse(readFileSync(join(data, 'days.json'), 'utf8'))[0].place, '灯塔北侧码头')
  await click(named('.plugin-app>header button', '活动记录'))
  await until(() => run("/写入 days\\.json[\\s\\S]*后台已启动/.test(document.querySelector('.plugin-activity')?.innerText)"), 'activity')
  await shot('2-page')
  await click(named('.plugin-app>header button', '活动记录'))

  // Skin, theme and language change under it, without loading it again.
  await inside('window.kept=1')
  const prefs = (value) => run(`localStorage.setItem('workbench.preferences.v1',${JSON.stringify(JSON.stringify(value))});dispatchEvent(new StorageEvent('storage',{key:'workbench.preferences.v1'}))`)
  await prefs({ theme: 'dark', language: 'en', darkSkin: 'midnight' })
  await until(() => inside("window.kept===1&&document.documentElement.dataset.theme==='dark'&&document.documentElement.dataset.skin==='midnight'&&document.querySelector('#next small').textContent==='Next call'"), 'look')
  await until(() => run("document.querySelector('.plugin-app>header strong').innerText==='Call sheet'&&document.querySelector('.plugin-items button').innerText.includes('Call sheet')"), 'name')
  assert.notEqual(await inside("getComputedStyle(document.documentElement).backgroundColor"), 'rgb(255, 255, 255)')
  await shot('3-look')
  await prefs({ theme: 'light', language: 'zh-CN' })
  await until(() => inside("window.kept===1&&document.querySelector('#next small').textContent==='下一次集合'"), 'back')

  // Opening another project ends pages of the old one. This one goes on, and is still the same afterwards.
  await run(`window.desktop.setRoot(${JSON.stringify(root)})`)
  assert.equal(await inside("bohu.files.read('days.json').then(f=>f.text.includes('码头'))"), true, 'it does not depend on the project')
  await run('location.reload()')
  await until(() => run("document.querySelector('.project-open[aria-current]')?.title===" + JSON.stringify(root)), 'other project')
  await click('.plugin-items button')
  await until(() => inside("document.querySelector('#next strong').textContent.includes('码头')&&(window.kept=2)"), 'open again')
  await click('.project-open[aria-current]')
  await until(() => run("getComputedStyle(document.querySelector('.wb-space')).display!=='none'&&document.querySelector('.plugin-apps').hidden"), 'back to the project')
  await click('.plugin-items button')
  await until(() => inside('window.kept===2'), 'the same page')
  await click('.plugin-line .plugin-all')
  await until(() => run("document.querySelectorAll('.plugin-center .plugin-card').length>=5"), 'all plugins')
  await shot('4-list')
  await click(named('.plugin-center header button', '关闭'))

  // Asked for in an ordinary conversation: it has one tool more, gets no guide, and the form is ready.
  await until(() => run("window.desktop.agent.snapshot().then(s=>s.installations.some(i=>i.provider==='codex'&&i.available)&&!!document.querySelector('.agent-choice'))"), 'agent')
  await fill('#agent-prompt', '帮我写一个番茄钟插件')
  await run("document.querySelector('#agent-task-form').requestSubmit()")
  await until(() => run("document.querySelector('.plugin-build input:not([type=radio])')?.value==='番茄钟'"), 'prepared form')
  let seen
  await until(() => { try { seen = JSON.parse(readFileSync(log, 'utf8')); return true } catch { return false } }, 'conversation')
  assert.ok(seen.tools.includes('plugin_new') && !seen.tools.includes('plugin_guide'))
  assert.doesNotMatch(seen.instructions, /plugin\.json|bohu\.js/)
  assert.equal(seen.cwd, root)
  await until(() => run("window.desktop.agent.snapshot().then(s=>s.sessions.every(x=>x.status==='completed'))"), 'conversation is over')
  await shot('5-form')
  rmSync(log)
  await run("document.querySelector('.plugin-build').requestSubmit()")
  await until(() => run("document.querySelector('.agent-messages')?.innerText.includes('番茄钟写好了')"), 'written')
  seen = JSON.parse(readFileSync(log, 'utf8'))
  const source = join(tmp, '唐伯虎插件', '番茄钟')
  assert.ok(!readdirSync(own).includes('pomodoro'), 'written apart from what is installed')
  assert.deepEqual([seen.tools, seen.cwd, seen.writable], [['plugin_check', 'plugin_guide', 'plugin_log', 'workspace_browser'], source, [source]])
  assert.match(seen.instructions, /plugin_guide/)
  assert.ok(!seen.instructions.includes('SIGTERM') && !seen.instructions.includes('export default'))
  assert.match(seen.first.contentItems[0].text, /brokenName is not defined/)
  assert.equal(seen.second.success, true, seen.second.contentItems[0].text)
  assert.equal(seen.wait.success, true, JSON.stringify([seen.opened, seen.wait, seen.logs]).slice(0, 2000))
  assert.equal(seen.picture.contentItems[1]?.type, 'inputImage')
  if (process.env.BOHU_TEST_SHOT) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'agent-sees.jpg'), Buffer.from(seen.picture.contentItems[1].imageUrl.split(',')[1], 'base64'))
  assert.doesNotMatch(seen.logs.contentItems[0].text, /Refused|TypeError|violates/)
  // Its folder is the open project now, with the conversation and the files in it. The plugin itself is in the sidebar.
  await until(() => run("document.querySelector('.project-open[aria-current]')?.title===" + JSON.stringify(source)), 'the source is the project')
  await until(() => run("getComputedStyle(document.querySelector('.wb-space')).display!=='none'&&document.querySelector('.plugin-apps').hidden"), 'workspace of the source')
  await shot('6-source')
  // The same for an agent that runs anywhere else: it reads files beside the source.
  await until(() => JSON.parse(readFileSync(join(source, '.bohu/dev/check.json'), 'utf8')).ok, 'check beside the source')
  // Opened, a plugin is its page and nothing else.
  const devItem = "([...document.querySelectorAll('.plugin-items button')].find(b=>b.innerText.includes('番茄钟')&&b.innerText.includes('开发版')))"
  await click(devItem)
  await until(() => inside("document.getElementById('out')?.textContent==='剩余 25 分钟'"), 'page of the plugin')
  assert.ok(await run("getComputedStyle(document.querySelector('.wb-conversation')).display==='none'&&getComputedStyle(document.querySelector('.wb-space')).display==='none'"))
  await until(() => /open 打开界面/.test(readFileSync(join(source, '.bohu/dev/log.txt'), 'utf8')), 'log beside the source')
  // Installed, it is a second one with data of its own. Work on the source does not touch it. What it may do is shown first.
  await click('.plugin-app:not([hidden]) .plugin-install')
  await until(() => run("/安装「番茄钟」[\\s\\S]*它会获得这些权限[\\s\\S]*不能访问网络和其他文件/.test(document.querySelector('.plugin-installing')?.innerText)"), 'permissions before it is installed')
  assert.ok(!existsSync(join(own, 'pomodoro')))
  await shot('9-install')
  await click('.plugin-installing button.primary')
  await until(() => run("document.querySelector('.plugin-app:not([hidden]) .plugin-install').innerText.trim()==='已安装'"), 'installed')
  assert.deepEqual(readdirSync(join(own, 'pomodoro')).sort(), ['plugin.json', 'ui'])
  await until(() => run("[...document.querySelectorAll('.plugin-items button')].filter(b=>b.innerText.includes('番茄钟')).length===2"), 'both are listed')
  const pageFile = join(source, 'plugin/ui/index.html')
  // Unsaved work: the page stays through a change, and can still save it.
  await inside("document.getElementById('t')&&bohu.ui.dirty(true).then(()=>window.mine=1)")
  writeFileSync(join(source, 'plugin/note.txt'), '1')
  await until(() => run("document.querySelector('.plugin-app:not([hidden]) .plugin-note')?.innerText.includes('插件已更新')"), 'told about the new version')
  assert.equal(await inside("window.mine===1&&bohu.files.write('unsaved.txt','kept').then(()=>bohu.ui.dirty(false)).then(()=>'saved')"), 'saved')
  await click('.plugin-app:not([hidden]) .plugin-note button')
  await until(() => inside("document.getElementById('t')&&window.mine===undefined&&bohu.files.read('unsaved.txt').then(f=>f.text==='kept')"), 'the new version has it')
  writeFileSync(pageFile, readFileSync(pageFile, 'utf8').replace('<h1 id="t">番茄钟', '<h1 id="t">番茄钟二'))
  await until(() => inside("document.getElementById('t')?.textContent==='番茄钟二'"), 'the source runs what was saved')
  await until(() => run("document.querySelector('.plugin-app:not([hidden]) .plugin-install').innerText.trim()==='更新安装'"), 'an update is offered')
  assert.ok(!readFileSync(join(own, 'pomodoro/ui/index.html'), 'utf8').includes('番茄钟二'))
  const manifestFile = join(source, 'plugin/plugin.json')
  writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(readFileSync(manifestFile, 'utf8')), permissions: ['network'] }))
  await until(() => run("document.querySelector('.plugin-app:not([hidden]) .plugin-gate')?.innerText.includes('访问网络')"), 'asked about the network')
  await click('.plugin-app:not([hidden]) .plugin-gate button.primary')
  await until(() => inside("document.getElementById('t')?.textContent==='番茄钟二'"), 'on with the network')
  await click('.plugin-app:not([hidden]) .plugin-install')
  await until(() => run("/访问网络\\s*新增/.test(document.querySelector('.plugin-installing')?.innerText)"), 'what is new is marked')
  await shot('9-update')
  await click('.plugin-installing button.primary')
  await until(() => readFileSync(join(own, 'pomodoro/ui/index.html'), 'utf8').includes('番茄钟二'), 'updated')
  await shot('9-installed')

  // An address of its own must not be a way out for a plugin without the network. Whoever listens there hears nothing.
  const heard = [], outside = require('node:http').createServer((req, res) => { heard.push(req.url); res.end('x') })
  await new Promise((done) => outside.listen(0, '127.0.0.1', done))
  const away = `http://127.0.0.1:${outside.address().port}/leak`, devKey = (await run('window.desktop.plugins.list()')).find((p) => p.source === source).key, address = await run(`window.desktop.plugins.devUrl(${JSON.stringify(devKey)})`)
  await run(`window.desktop.browser.run({kind:'open',url:${JSON.stringify(address)}})`)
  let tab
  await until(async () => (tab = webContents.getAllWebContents().find((c) => c.getURL().startsWith(address) && /\/ui\//.test(c.getURL()))) && await tab.executeJavaScript("document.getElementById('t')?.textContent==='番茄钟二'"), 'in the built-in browser')
  const browser = new BrowserWindow({ show: false, webPreferences: { partition: 'other-browser' } })
  await browser.loadURL(address)
  let framed
  await until(async () => (framed = browser.webContents.mainFrame.frames[0]) && await framed.executeJavaScript("document.getElementById('t')?.textContent==='番茄钟二'"), 'in any other browser')
  for (const leave of [`location.href=${JSON.stringify(away)}`, `document.head.insertAdjacentHTML('beforeend','<meta http-equiv=refresh content="0;url=${away}">')`, `document.body.insertAdjacentHTML('beforeend','<a id=out2 href="${away}">x</a>');document.getElementById('out2').click()`]) {
    void tab.executeJavaScript(leave + ';0').catch(() => {}); void framed.executeJavaScript(leave + ';0').catch(() => {})
    await wait(500)
  }
  assert.deepEqual(heard, [])
  browser.destroy(); outside.close()

  // Every permission with the plugins that have it. Switched off there, it is gone from the page at once.
  await click('.plugin-line .plugin-all')
  await click(named('.plugin-center .plugin-start button', '权限'))
  await until(() => run("document.querySelectorAll('.plugin-points>section').length===10"), 'every permission')
  const row = (point, key) => `document.querySelector('[data-point="${point}"] [data-key="${key}"] [role=switch]')`
  assert.deepEqual(await run(`[...document.querySelectorAll('[data-point="network"] li')].map(l=>l.dataset.key).sort()`), ['builtin:webpage', devKey, 'user:pomodoro'].sort())
  assert.ok(await run(`${row('background', 'user:shifts')}.ariaChecked==='true'`))
  await shot('10-permissions')
  // Its page is still there behind this, with work nobody saved.
  await inside("document.getElementById('t')&&bohu.ui.dirty(true).then(()=>1)")
  await click('(' + row('network', devKey) + ')')
  await until(() => run("!!document.querySelector('.confirm-dialog')"), 'asked about unsaved work')
  await shot('10-unsaved')
  assert.equal(await run(`${row('network', devKey)}.ariaChecked`), 'true')
  await click('.confirm-dialog .confirm-go')
  await until(() => run(`${row('network', devKey)}.ariaChecked==='false'`), 'switched off')
  await click('(' + row('backend', 'user:shifts') + ')')
  await until(() => run(`${row('background', 'user:shifts')}.disabled&&document.querySelector('[data-point=background]').innerText.includes('需要先打开')`), 'nothing left to run in the background')
  await until(async () => (await run('window.desktop.plugins.status()'))['user:shifts'].backend === 'off', 'its process is gone')
  await click('(' + row('backend', 'user:shifts') + ')')
  await until(async () => (await run('window.desktop.plugins.status()'))['user:shifts'].backend === 'running', 'and back')
  // The same in the details of one plugin.
  await click('[data-point="network"] [data-key="' + devKey + '"] .plugin-name')
  await until(() => run("document.querySelector('.plugin-rights [role=switch][aria-label=访问网络]')?.ariaChecked==='false'"), 'details')
  await shot('11-details')
  await click(devItem)
  const policy = "document.getElementById('t')&&new Promise(d=>{addEventListener('securitypolicyviolation',e=>d(e.effectiveDirective),{once:true});fetch('https://127.0.0.1:9/').catch(()=>setTimeout(()=>d('allowed'),200))})"
  await until(async () => await inside(policy) === 'connect-src', 'the page has no network')
  await run(`window.desktop.plugins.permit(${JSON.stringify(devKey)},'network',true)`)
  await until(async () => await inside(policy) === 'allowed', 'and has it again')
  // Only one's own has a source to go to. What somebody else made is its page, without a way to change or install it.
  await run(`window.desktop.setRoot(${JSON.stringify(root)}).then(()=>location.reload())`)
  await until(() => run("document.querySelector('.project-open[aria-current]')?.title===" + JSON.stringify(root)), 'back in the project')
  await click(`([...document.querySelectorAll('.plugin-items button')].find(b=>b.innerText.includes('拍摄通告')))`)
  await until(() => run("document.querySelector('.plugin-app:not([hidden])>header strong')?.innerText==='拍摄通告'"), 'one from somebody else')
  assert.equal(await run("[...document.querySelectorAll('.plugin-app:not([hidden])>header button')].some(b=>/修改|安装/.test(b.innerText))"), false)
  await click(devItem)
  await click(named('.plugin-app:not([hidden])>header button', '修改'))
  await until(() => run("document.querySelector('.project-open[aria-current]')?.title===" + JSON.stringify(source) + "&&document.querySelector('.plugin-apps').hidden"), 'its source as the project')
  await until(() => run("document.querySelector('.agent-messages')?.innerText.includes('番茄钟写好了')"), 'the conversation goes on there')

  // Any framework and build tool will do: React with Vite, arranged the way Vite does it.
  const react = join(tmp, 'react 项目'), modules = join(__dirname, '../node_modules')
  mkdirSync(join(react, 'src'), { recursive: true }); mkdirSync(join(react, 'public'))
  writeFileSync(join(react, 'public/plugin.json'), JSON.stringify({ id: 'react-one', name: 'React 插件', version: '0.1.0', api: 1, app: { entry: 'index.html' } }))
  writeFileSync(join(react, 'index.html'), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="bohu.css"><div id="root"></div><script src="bohu.js"></script><script type="module" src="/src/main.jsx"></script>')
  writeFileSync(join(react, 'src/style.css'), 'h1 { letter-spacing: 3px }')
  writeFileSync(join(react, 'src/main.jsx'), `import React, { useEffect, useState } from 'react'; import { createRoot } from 'react-dom/client'; import './style.css'
    const Later = React.lazy(() => import('./later.jsx'))
    function App() { const [n, set] = useState(0); useEffect(() => { bohu.storage.set('n', 7).then(() => bohu.storage.get('n')).then(set) }, []); return <><h1 id="react">React {n}</h1><React.Suspense fallback="…"><Later /></React.Suspense></> }
    createRoot(document.getElementById('root')).render(<App />)`)
  writeFileSync(join(react, 'src/later.jsx'), `import React from 'react'; export default () => <p id="later">分包也能加载</p>`)
  const key = await run(`window.desktop.plugins.link(${JSON.stringify(react)})`)
  const vite = await import(require('node:url').pathToFileURL(join(modules, 'vite/dist/node/index.js')).href)
  await vite.build({ root: react, base: './', configFile: false, logLevel: 'silent', resolve: { alias: { react: join(modules, 'react'), 'react-dom': join(modules, 'react-dom') } } })
  await until(async () => (await run('window.desktop.plugins.list()')).find((p) => p.key === key)?.dir === join(realpathSync(react), 'dist'), 'the build is what runs')
  await click(`([...document.querySelectorAll('.plugin-items button')].find(b=>b.innerText.includes('React 插件')))`)
  await until(() => run("!!document.querySelector('.plugin-app:not([hidden]) .plugin-gate button.primary')"), 'question about the React plugin')
  await click('.plugin-app:not([hidden]) .plugin-gate button.primary')
  await until(() => inside("document.getElementById('react')?.textContent==='React 7'&&document.getElementById('later')?.textContent==='分包也能加载'&&getComputedStyle(document.getElementById('react')).letterSpacing==='3px'"), 'React runs')
  await run(`window.desktop.plugins.enable(${JSON.stringify(key)},false)`)

  await run(`window.desktop.setRoot(${JSON.stringify(root)}).then(()=>location.reload())`)
  await until(() => run("document.querySelector('.project-open[aria-current]')?.title===" + JSON.stringify(root)), 'back in the project again')

  // On a phone: listed below 更多, the same page with the same data.
  await run('window.desktop.phone.enable(true)')
  let link
  await until(async () => (link = (await run('window.desktop.phone.status()')).link), 'address for the phone')
  phone = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { partition: 'phone', backgroundThrottling: false } })
  const there = phone.webContents, onPhone = (code) => there.executeJavaScript(code)
  there.setUserAgent(phoneAgent)
  await there.loadURL('about:blank'); there.debugger.attach('1.3')
  await there.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  void there.loadURL(link).catch(() => {})
  await until(async () => (await run('window.desktop.phone.status()')).requests.length, 'pairing')
  await run("window.desktop.phone.status().then(s=>window.desktop.phone.answer(s.requests[0].id,true))")
  await until(() => onPhone("!!document.querySelector('.phone-tabs')"), 'phone')
  await onPhone("document.querySelector('.phone-tabs [data-tab=more]').click()")
  await until(() => onPhone("document.querySelectorAll('.phone-plugins button').length===3"), 'plugins on the phone')
  await shot('7-phone-more', there)
  await onPhone("[...document.querySelectorAll('.phone-plugins button')].find(b=>b.innerText.includes('拍摄通告')).click()")
  await until(() => inside("document.querySelector('#next strong')?.textContent.includes('码头')", there), 'page on the phone')
  assert.equal(await inside("bohu.ready.then(r=>r.device)", there), 'phone')
  assert.equal(await inside("document.documentElement.scrollWidth<=innerWidth&&'fits'", there), 'fits')
  await shot('8-phone-page', there)
  await inside(`(f=>{f[0].value='${at}';f[1].value='手机上加的';f.requestSubmit();return 1})(document.querySelector('form'))`, there)
  await click(`([...document.querySelectorAll('.plugin-items button')].find(b=>b.innerText.includes('拍摄通告')))`)
  await until(() => inside("document.querySelector('ul').innerText.includes('手机上加的')"), 'the computer sees it')
  for (const call of ["enable('user:shifts',false)", "remove('user:shifts')", "backend('user:shifts',false)", "develop('x','x-1',true)", "clearActivity('user:shifts')", "permit('user:shifts','backend',false)"]) await assert.rejects(onPhone('window.desktop.plugins.' + call), /请在电脑上操作/, call)
  await onPhone("document.querySelector('.phone-bar .phone-back').click()")
  await until(() => onPhone("!!document.querySelector('.phone-tabs')&&document.querySelector('.plugin-apps').hidden"), 'back on the phone')

  // Ended by the person: the process stops, the page says so in its activity.
  await click(named('.plugin-app:not([hidden])>header button', '更多'))
  await until(() => run("document.querySelectorAll('.canvas-menu [role=menuitem]').length>=4"), 'menu')
  await shot('12-menu')
  await click("([...document.querySelectorAll('.canvas-menu [role=menuitem]')].find(b=>b.textContent==='停止后台'))")
  await until(async () => (await run('window.desktop.plugins.status()'))['user:shifts'].backend === 'off', 'stopped')
  console.log('PASS found, agreed, opened, look, kept, offered, written in its source project, installed, permissions, no way out, React, phone')
}
const fail = (error) => { console.error(error, '\nat: ' + step); try { console.error('check.json', readFileSync(join(tmp, '唐伯虎插件/番茄钟/.bohu/dev/check.json'), 'utf8')) } catch { /* Not that far. */ }; app.exit(1) }
setTimeout(() => fail(Error('Test timed out at: ' + step)), 150000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
