// npm run build && node_modules/.bin/electron scripts/test-plugin-extensions.cjs
// A page of one plugin inside a page of another, in the client and in the browser of a colleague: what it can reach, what
// the two say to each other, and what is left when it is switched off. BOHU_TEST_SHOT=<folder> keeps pictures, BOHU_TEST_THEME=dark.
const { app, nativeTheme, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-extensions-'))), profile = join(tmp, 'profile'), root = join(tmp, '项目')
const put = (id, files) => { const dir = join(profile, 'plugins', id); mkdirSync(join(dir, 'ui'), { recursive: true }); for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), typeof text === 'string' ? text : JSON.stringify(text)) }
mkdirSync(root)
put('grid', {
  'plugin.json': { id: 'grid', name: '小表格', version: '1.0.0', api: 1, app: { entry: 'ui/index.html' }, look: { color: '#2f7cf6' }, points: [{ id: 'field', version: 1, title: '字段', data: 'field.json', pages: true, gives: '读写用到它的那一格' }] },
  'field.json': { type: 'object', required: ['type'], properties: { type: { type: 'string' } } }, 'ui/own.txt': 'of the grid',
  'ui/index.html': `<!doctype html><meta charset="utf-8"><script src="bohu.js"></script><link rel="stylesheet" href="bohu.css"><body style="padding:20px"><h2>小表格</h2><ul id="list"></ul><p id="cell">旧内容</p><div id="box"></div><script>
    const $ = id => document.getElementById(id); window.blocked = []
    addEventListener('securitypolicyviolation', e => blocked.push(e.violatedDirective))
    const list = async () => $('list').replaceChildren(...(await bohu.extensions.list('field')).map(e => Object.assign(document.createElement('li'), { textContent: e.title + ' · ' + e.plugin.name })))
    bohu.on('extensions', list); list()
    window.edit = async () => {
      const [one] = await bohu.extensions.list('field'); window.page = await bohu.extensions.open(one.key, 'editor', { context: { value: $('cell').textContent } })
      page.frame.style.cssText = 'width:100%;height:240px;border:1px solid var(--line);border-radius:10px'
      page.on('save', value => { $('cell').textContent = value; page.send('saved', true) })
      $('box').replaceChildren(page.frame)
    }</script>`,
})
put('board', {
  'plugin.json': { id: 'board', name: '画板', version: '0.1.0', api: 1, description: '在表格里画图', look: { color: '#d0632c' }, extends: [{ point: 'grid/field', version: 1, id: 'board', title: '画板', data: { type: 'board' }, pages: { editor: 'ui/index.html#/field' } }, { point: 'grid/field', version: 2, id: 'later', title: '新画板', data: { type: 'later' } }] },
  'ui/own.txt': 'of the board',
  'ui/index.html': `<!doctype html><meta charset="utf-8"><script src="bohu.js"></script><link rel="stylesheet" href="bohu.css"><body style="padding:16px"><strong>画板</strong> <input id="value"> <button class="primary" id="save">保存</button> <span id="said"></span><script>
    const $ = id => document.getElementById(id); window.at = location.hash
    bohu.extension.then(({ context, send, on }) => { $('value').value = context.value; $('save').onclick = () => send('save', $('value').value); on('saved', () => { $('said').textContent = '已保存' }) })
    window.reach = async (grid) => { const out = {}, look = async (name, work) => { try { out[name] = await work() } catch (e) { out[name] = 'no' } }
      await look('own', () => fetch('own.txt').then(r => r.status)); await look('grid', () => fetch(grid + 'ui/ui/own.txt').then(r => r.status)); await look('net', () => fetch('https://example.com').then(r => r.status))
      await look('around', () => !!parent.document.body); await look('top', () => !!top.document.body); await look('kept', () => !!localStorage); out.referrer = document.referrer
      await look('storage', async () => { await bohu.storage.set('a', 7); return bohu.storage.get('a') }); await look('window', () => bohu.ui.browse('https://example.com').then(() => 'yes')); await look('nested', () => bohu.extensions.list('field').then(() => 'yes'))
      return out }</script>`,
})
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide(); app.commandLine.appendSwitch('lang', 'zh-CN')
const theme = process.env.BOHU_TEST_THEME || 'light'; nativeTheme.themeSource = theme

let step = 'start'
async function test(win) {
  const web = win.webContents, run = (code, contents = web) => contents.executeJavaScript(code)
  const until = async (work, note, tries = 250) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([Promise.resolve().then(work).catch(() => false), wait(3000)])) return; await wait(40) } throw Error('Timeout: ' + note) }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim().startsWith(${JSON.stringify(text)})||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const click = async (scope, text) => { await until(() => run(`!!${named(scope, text)}`), step + ', then ' + text); await run(named(scope, text) + '.click()') }
  const frames = (contents) => contents.mainFrame.framesInSubtree.filter((f) => /\/ui\//.test(f.url)), outer = (code, c = web) => frames(c).find((f) => f.parent === c.mainFrame).executeJavaScript(code), inner = (code, c = web) => frames(c).find((f) => f.parent !== c.mainFrame).executeJavaScript(code)
  const shot = async (name, contents = web) => { if (process.env.BOHU_TEST_SHOT) { await wait(700); writeFileSync(join(process.env.BOHU_TEST_SHOT, `extensions-${theme}-${name}.png`), (await contents.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  await until(() => run("!!document.querySelector('.plugin-line')"), 'client')
  await run("document.querySelector('.guide-close,.guide button[aria-label=关闭]')?.click()")
  const enable = (key, on = true) => run(`window.desktop.plugins.list().then(l=>{const p=l.find(p=>p.key===${JSON.stringify(key)});return window.desktop.plugins.enable(p.key,${on},p.permissions,{opens:p.opens})}).then(()=>1)`)
  await enable('user:grid')
  await run("document.querySelector('.plugin-fold[aria-expanded=false]')?.click()")

  // What it adds, and what it gets to see, before it runs.
  await run("document.querySelector('.plugin-line .plugin-all').click()")
  await click('.plugin-card button', '画板')
  await until(() => run("document.querySelector('.plugin-permissions')?.innerText.includes('小表格 · 字段：读写用到它的那一格')"), 'what it gets')
  await shot('before')
  await enable('user:board')
  await until(() => run("(t=>t?.includes('小表格 · 字段「画板」')&&t.includes('需要更新「小表格」'))(document.querySelector('.plugin-extensions')?.innerText)"), 'what it adds')
  await shot('extension')
  await click('.plugin-center header button', '全部插件'); await click('.plugin-card button', '小表格')
  await until(() => run("(t=>t?.includes('扩展')&&t.includes('画板')&&t.includes('字段「画板」'))(document.querySelector('.plugin-extensions')?.innerText)"), 'from the other side')
  await shot('provider')

  const both = async (contents, where) => {
    await until(() => outer("document.getElementById('list').innerText==='画板 · 画板'", contents), where + ': listed')
    await outer('edit()', contents)
    await until(() => inner("document.getElementById('value').value==='旧内容'", contents), where + ': it got the cell')
    const grid = await outer("bohu.url('').replace(/file\\/$/,'')", contents)
    assert.deepEqual(await inner(`reach(${JSON.stringify(grid)})`, contents), { own: 200, grid: 'no', net: 'no', around: 'no', top: 'no', kept: 'no', referrer: '', storage: 7, window: 'no', nested: 'no' }, where)
    assert.equal(await inner('at', contents), '#/field')
    // The page around it can neither read it nor show anything else.
    assert.equal(await outer("(()=>{try{return !!page.frame.contentDocument}catch{return false}})()", contents), false)
    assert.equal(await outer("fetch(page.url).then(()=>'read',()=>'no')", contents), 'no')
    assert.deepEqual(await outer("(async()=>{blocked.length=0;const f=document.createElement('iframe');f.src='https://example.com';document.body.append(f);await new Promise(d=>setTimeout(d,300));f.remove();return blocked.map(b=>b.split('-src')[0])})()", contents), ['frame'])
    // It cannot pass as the extension either: a frame of its own does not know the secret.
    assert.equal(await outer(`(async()=>{const id=page.id,f=document.createElement('iframe');f.srcdoc='<script>addEventListener("message",e=>e.data.bohu==="connect"&&parent.postMessage("in","*"));top.postMessage({bohu:"hello",secret:"'+id+'"},"*")<\\/script>';let got='nothing';addEventListener('message',e=>{if(e.data==='in')got='in'});document.body.append(f);await new Promise(d=>setTimeout(d,500));f.remove();return got})()`, contents), 'nothing')
    await inner("document.getElementById('value').value='" + where + "';document.getElementById('save').click()", contents)
    await until(() => outer("document.getElementById('cell').textContent==='" + where + "'", contents), where + ': the cell is written')
    await until(() => inner("document.getElementById('said').textContent==='已保存'", contents), where + ': it hears back')
    await shot(where, contents)
  }
  await click('.plugin-items button', '小表格')
  await until(() => outer("!!window.edit"), 'the page')
  await both(web, 'client')
  // The look follows the application in both.
  const bg = () => inner("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()"), before = await bg()
  nativeTheme.themeSource = theme === 'dark' ? 'light' : 'dark'
  await until(async () => (await bg()) !== before, 'the other theme'); nativeTheme.themeSource = theme
  // It loads again, and gets everything anew.
  await inner('location.reload()'); await until(() => inner("document.getElementById('value').value==='旧内容'"), 'loaded again')
  await inner("document.getElementById('value').value='again';document.getElementById('save').click()"); await until(() => outer("document.getElementById('cell').textContent==='again'"), 'still connected')

  // In the browser of a colleague, over the network.
  await click('.plugin-app header button', '分享给同事'); await click('.share-dialog button', '开始分享')
  await until(() => run("!!document.querySelector('.share-dialog .phone-code')"), 'link')
  const link = (await run('window.desktop.phone.status()')).shares[0].link; await click('.share-dialog button', '完成')
  const guest = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { partition: 'colleague', backgroundThrottling: false } }), there = guest.webContents
  await guest.loadURL(link); await until(() => run("!document.getElementById('f').hidden", there), 'name')
  await run("(m=>{m.value='小王';document.getElementById('f').requestSubmit()})(document.getElementById('m'))", there)
  await click('.phone-request button', '允许')
  await until(() => outer("!!window.edit", there), 'the colleague is in')
  await both(there, 'colleague')
  assert.match(frames(there).find((f) => f.parent !== there.mainFrame).url, /^http:\/\/[^/]+\/plugin\/[a-f0-9]{48}\/[a-f0-9]{48}\/ui\//)

  // Switched off: it is gone from the list, and what was written stays.
  await enable('user:board', false)
  await until(() => outer("document.getElementById('list').innerText===''"), 'gone'); await until(() => outer("document.getElementById('list').innerText===''", there), 'gone there as well')
  assert.equal(await outer("document.getElementById('cell').textContent"), 'again')
  await enable('user:board'); await until(() => outer("document.getElementById('list').innerText==='画板 · 画板'"), 'back')
  console.log('PASS ' + theme + ': permission, details, both sides, sealed off, client, look, reload, colleague, off and on')
}
const end = (code) => { rmSync(tmp, { recursive: true, force: true }); app.exit(code) }
const fail = (error) => { console.error('FAIL at: ' + step, error); end(1) }
setTimeout(() => fail(Error('Test timed out')), 120_000)
app.on('window-all-closed', () => {})
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setSize(1360, 880)
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => end(0), fail))
})
require('../out/main/index.js')
