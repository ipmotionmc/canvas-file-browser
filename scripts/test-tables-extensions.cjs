// BOHU_TABLES_OUT=<tools/bohu-plugin/out of Xinghan> node_modules/.bin/electron scripts/test-tables-extensions.cjs
// The plugins that Xinghan publishes for its tables, inside the real tables plugin: installed from the menu of a new column,
// a cell and a file written with each of them, and what is left when one is gone. BOHU_TEST_SHOT=<folder> keeps pictures, BOHU_TEST_THEME=dark.
const { app, nativeTheme, dialog, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync, execSync } = require('node:child_process')
const { createServer } = require('node:http')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, cpSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const out = process.env.BOHU_TABLES_OUT, platform = process.platform + '-' + process.arch
const ids = ['xinghan', 'xinghan-whiteboard', 'xinghan-excel-field', 'xinghan-mindmap', 'xinghan-richtext-field', 'xinghan-json-field']
const from = (id) => join(out, id === 'xinghan' ? platform : 'extensions', id)
if (!out || !ids.every((id) => existsSync(join(from(id), 'plugin.json')))) { console.error('BOHU_TABLES_OUT needs the built plugin and its extensions (tools/bohu-plugin/build.mjs and extensions.mjs)'); process.exit(1) }
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-table-extensions-'))), profile = join(tmp, 'profile'), first = join(tmp, '灯塔短片'), cdn = join(tmp, 'cdn'), theme = process.env.BOHU_TEST_THEME || 'light'
for (const dir of [profile, first, cdn, join(tmp, 'home')]) mkdirSync(dir, { recursive: true })
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root: first }))
for (const id of ids) {
  mkdirSync(join(cdn, id)); cpSync(from(id), join(cdn, id, id), { recursive: true })
  // The version of the client in the repository may still be the one before.
  const file = join(cdn, id, id, 'plugin.json'), { requires: _, ...manifest } = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify(manifest))
}
const publicKey = execFileSync('node', ['--experimental-transform-types', '--import', './tests/register.mjs', '--input-type=module', '-e', `
  import { createHash, generateKeyPairSync, sign } from 'node:crypto'
  import { readFileSync, writeFileSync } from 'node:fs'
  const { pack } = await import('./scripts/release/pluginPackage.mjs'), { contents } = await import('./src/main/plugins/store.ts'), { addsOf, requiredPermissions, opensOf, lintManifest } = await import('./src/core/plugins.ts')
  const [cdn, platform, ...ids] = process.argv.slice(1), { publicKey, privateKey } = generateKeyPairSync('ed25519')
  for (const id of ids) {
    const at = cdn + '/' + id, dir = at + '/' + id, { digest, files } = await contents(dir), { manifest, problems } = lintManifest(JSON.parse(readFileSync(dir + '/plugin.json', 'utf8')), (path) => files.has(path)), data = pack(dir, id), on = id === 'xinghan' ? platform : 'any'
    if (!manifest || problems.length) throw Error(id + ' ' + problems.join())
    writeFileSync(at + '/' + manifest.version + '-' + on + '.tgz', data)
    const list = { kind: 'bohu-plugin', id, serial: 1, releases: [{ version: manifest.version, app: '0.1.0', permissions: requiredPermissions(manifest), opens: opensOf(manifest), extends: addsOf(manifest), platforms: { [on]: { size: data.length, sha256: createHash('sha256').update(data).digest('hex'), content: digest } } }] }
    writeFileSync(at + '/index.json', JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), privateKey).toString('base64') }))
  }
  process.stdout.write(publicKey.export({ type: 'spki', format: 'pem' }))`, cdn, platform, ...ids], { cwd: join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const server = createServer((req, res) => { const file = join(cdn, req.url.split('?')[0].slice(1)); if (existsSync(file)) res.end(readFileSync(file)); else res.writeHead(404).end() })
app.setPath('userData', profile); app.setPath('sessionData', profile); app.setPath('documents', tmp); app.dock?.hide(); app.commandLine.appendSwitch('lang', 'zh-CN')
nativeTheme.themeSource = theme
process.env.HOME = process.env.USERPROFILE = join(tmp, 'home')

let step = 'start', win, phone
const said = [], programs = () => process.platform === 'win32' ? [] : execSync('ps -axo pid=,command=').toString().split('\n').filter((line) => line.includes(join(profile, 'plugin-runtime')) && /\/bin\/[^/]+\/xinghan/.test(line)).map((line) => +line.trim().split(' ')[0])
async function test() {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  // The drawing editor names a second place for its fonts and never needs it.
  web.on('console-message', (e) => { if (!/esm\.sh/.test(e.message) && (e.level === 'error' || /Content Security|Refused/.test(e.message))) said.push(e.message.slice(0, 400)) })
  const frames = (c = web) => c.mainFrame.framesInSubtree.filter((f) => /\/ui\//.test(f.url)), outer = (c = web) => frames(c).find((f) => f.parent === c.mainFrame), inner = (c = web) => frames(c).filter((f) => /[a-f0-9]{48}\/[a-f0-9]{48}\/ui\//.test(f.url)).at(-1)
  const on = async (frame, code) => frame && Promise.race([frame.executeJavaScript(code), wait(5000)])
  const table = (code) => on(outer(), code), ext = (code) => on(inner(), code)
  const until = async (work, note, tries = 300) => { step = note; let why; for (let n = 0; n < tries; n++) { try { if (await Promise.race([work(), wait(4000)])) return } catch (e) { why = e } await wait(50) } throw Error('Timeout: ' + note + ' ' + (why?.message ?? '') + '\npage: ' + await table('document.body.innerText.slice(0,900)').catch(() => '')) }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(700); writeFileSync(join(process.env.BOHU_TEST_SHOT, `tables-${theme}-${name}.png`), (await web.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].filter(b=>b.offsetParent!==null||getComputedStyle(b).position==='fixed').find(b=>b.innerText.trim()===${JSON.stringify(text)}||b.innerText.trim().startsWith(${JSON.stringify(text + '\n')})||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const click = async (where, selector) => { const e = selector.startsWith('(') ? selector : `document.querySelector(${JSON.stringify(selector)})`; await until(() => where(`!!(${e})`), step + ', then ' + selector.slice(0, 140)); await where(`(${e}).click()`) }
  /** Menus of the page open on a pointer, not on a click. */
  const press = async (where, selector) => { const e = selector.startsWith('(') ? selector : `document.querySelector(${JSON.stringify(selector)})`; await until(() => where(`!!(${e})`), step + ', then press ' + selector.slice(0, 140)); await where(`(e=>{const o={bubbles:true,cancelable:true,composed:true,button:0,pointerId:1,isPrimary:true,pointerType:'mouse'};e.dispatchEvent(new PointerEvent('pointerdown',{...o,buttons:1}));e.dispatchEvent(new PointerEvent('pointerup',o));e.click()})(${e})`) }
  const place = async () => run("(r=>({x:r.x,y:r.y}))([...document.querySelectorAll('iframe')].find(f=>f.offsetParent).getBoundingClientRect())")
  // The window stays hidden, where ordinary input does not reach the page.
  web.debugger.attach('1.3')
  const mouse = (type, x, y, more = {}) => web.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : more.buttons ?? 0, clickCount: 1, ...more })
  const tap = async (x, y, times = 1) => { await mouse('mouseMoved', x, y, { button: 'none' }); for (let n = 1; n <= times; n++) { await mouse('mousePressed', x, y, { clickCount: n, buttons: 1 }); await mouse('mouseReleased', x, y, { clickCount: n }); await wait(30) } }
  const drag = async (points) => { await mouse('mouseMoved', ...points[0], { button: 'none' }); await mouse('mousePressed', ...points[0], { buttons: 1 }); for (const p of points.slice(1)) { await mouse('mouseMoved', ...p, { buttons: 1 }); await wait(30) } await mouse('mouseReleased', ...points.at(-1)) }
  const type = (text) => web.debugger.sendCommand('Input.insertText', { text })
  await until(() => run("!!document.querySelector('.plugin-line')"), 'client')
  await run("document.querySelector('.guide-close,.guide button[aria-label=关闭]')?.click()")
  const install = (id) => run(`window.desktop.plugins.checkOffers().then(()=>window.desktop.plugins.offers()).then(l=>{const o=l.find(o=>o.id===${JSON.stringify(id)});return window.desktop.plugins.installOffer(o.id,{version:o.version,permissions:o.permissions,opens:o.opens})}).then(()=>1)`)
  await install('xinghan')
  let saves = [join(tmp, '拍摄排期')]
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: saves.shift() })
  await until(() => run("!!document.querySelector('.open-project')"), 'new project')
  await click(run, '.open-project'); await click(run, '.canvas-menu [data-command^="of:"]'); await click(run, '.canvas-menu [data-command="project:xinghan/base"]')
  await until(() => table("!!document.querySelector('canvas,[role=grid]')"), 'table', 600)
  await web.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 2000, height: 1000, deviceScaleFactor: 1, mobile: false })
  await click(run, "([...document.querySelectorAll('button')].find(b=>/最大化|展开工作区|全屏/.test(b.title+b.getAttribute('aria-label'))))")
  await wait(1200)

  const key = async (key, vk) => { for (const type of ['keyDown', 'keyUp']) await web.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: vk, ...(key === 'Enter' && type === 'keyDown' && { text: '\r' }) }) }
  const row = async () => (await table("fetch(bohu.server.url('bohu/agent/query_rows'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({input:{table:'表格 1'}})}).then(r=>r.json())")).value.rows[0].values
  // Every column is 150 wide, after 310 for the sidebar and the numbers of the rows.
  let columns = 4
  const add = async (id, name) => {
    await tap(933 + 150 * (columns - 4), 104)
    await press(table, '[data-testid=field-type-trigger]')
    await until(() => table("!!document.querySelector('[data-testid=field-type-picker]')"), 'types of columns')
    if (id === ids[1]) await shot('types')
    await click(table, `[data-value="offer:${id}"]`)
    await until(() => run("document.querySelector('.use-dialog .plugin-permissions')?.innerText.includes('读写用到它的那一格')"), 'what it gets')
    if (id === ids[1]) await shot('install')
    await click(run, '.use-dialog button.primary')
    await until(() => table(`document.querySelector('[data-testid=field-type-trigger]')?.innerText.includes(${JSON.stringify(name)})`), 'chosen by itself: ' + name, 500)
    // Settings of the column itself, from the small box that is open in the tables. It stays open, and takes them.
    if (id === ids[2]) {
      await click(table, '[data-testid=plugin-field-config-open]'); await until(() => ext("!!document.querySelector('canvas')"), 'settings of the column'); await wait(1500)
      const [x, y] = await around(); await tap(x + 90, y + 220); await wait(200); await type('模板'); await key('Enter', 13); await wait(500); await shot('column')
      await click(ext, "([...document.querySelectorAll('button')].find(b=>b.innerText.trim()==='保存配置'))"); await until(gone, 'settings saved')
      await until(() => table("/已配置|修改配置|编辑配置/.test(document.querySelector('[data-testid=plugin-field-config-section]')?.innerText)"), 'the column has them'); await shot('column-after')
    }
    await click(table, "([...document.querySelectorAll('button')].find(b=>b.innerText.startsWith('添加字段')))")
    await until(() => table("!document.querySelector('[data-testid=field-type-trigger]')"), 'added'); await wait(700)
    return columns++
  }
  // Editors of cells are over the whole window, whatever the tables have of it, and never in the page of the tables.
  const gone = () => run("!document.querySelector('.plugin-dialog')"), button = (id) => click(run, `.plugin-dialog-action[data-id=${id}]`), close = async () => { await click(run, '.plugin-dialog-close'); await until(gone, 'closed') }
  const open = async (n, ready) => {
    await tap(385 + 150 * n, 140, 2); await until(async () => !(await gone()), 'editor'); await until(() => ext(ready), 'content of the editor'); await wait(1500)
    const off = await run("(r=>[r.x+r.width/2-innerWidth/2,r.y+r.height/2-innerHeight/2])(document.querySelector('.plugin-dialog').getBoundingClientRect())")
    assert.ok(off.every((n) => Math.abs(n) < 1), 'in the middle of the window: ' + off); assert.ok(await table("!document.querySelector('[data-plugin-modal]')"))
  }
  /** Where the page of the extension is in the window: a dialog, or a file inside the tables. */
  const around = async () => {
    const dialog = await run("(f=>f&&(r=>[r.x,r.y,r.width,r.height])(f.getBoundingClientRect()))(document.querySelector('.plugin-dialog iframe'))"); if (dialog) return dialog
    const { x, y } = await place(), [a, b, w, h] = await table("(r=>[r.x,r.y,r.width,r.height])([...document.querySelectorAll('iframe')].find(f=>f.offsetParent).getBoundingClientRect())"); return [x + a, y + b, w, h]
  }
  const spot = async (selector, times = 1, dx = 0, dy = 0) => { const [x, y] = await around(), [a, b] = await ext(`(r=>[r.x+r.width/2,r.y+r.height/2])(${selector}.getBoundingClientRect())`); await tap(x + a + dx, y + b + dy, times) }
  const near = async (dx, dy) => { const [x, y, w, h] = await around(); await tap(x + w / 2 + dx, y + h / 2 + dy) }
  const save = async () => { await click(run, named('.plugin-dialog-action', '保存')); await until(gone, 'saved'); await wait(900) }
  const canvas = "!!document.querySelector('canvas')", box = Array.from({ length: 12 }, (_, i) => [25 * i - 140, 18 * i - 60]), rectangle = async () => { await spot("document.querySelector('[data-testid=toolbar-rectangle]').parentElement"); await wait(400) }
  const draw = async (points = box) => { const [x, y, w, h] = await around(); await drag(points.map(([a, b]) => [x + w / 2 + a, y + h / 2 + b])) }
  const each = [
    { id: ids[1], name: '画板', ready: canvas, write: async () => { await rectangle(); await draw() }, cell: (v) => assert.equal(v, '1 个图形'), again: "!document.body.innerText.includes('开始绘图')" },
    { id: ids[2], name: 'Excel 文档', ready: canvas, write: async () => { await around().then(([x, y]) => tap(x + 90, y + 139)); await wait(200); await type('镜头'); await key('Enter', 13); await wait(300); await type('42'); await key('Enter', 13) }, cell: (v) => assert.equal(v, '镜头 · 42') },
    { id: ids[3], name: '思维导图', ready: "!!document.querySelector('.smm-node')", write: async () => {
      const off = await ext("(([a,b])=>[a.x+a.width/2-b.x-b.width/2,a.y+a.height/2-b.y-b.height/2])([document.querySelector('.smm-node'),document.querySelector('.xh-map')].map(e=>e.getBoundingClientRect()))")
      assert.ok(off.every((n) => Math.abs(n) < 6), 'the first topic is in the middle: ' + off)
      await spot("document.querySelector('.smm-node')"); await wait(300); await key('Tab', 9); await wait(500); await type('灯塔'); await wait(200); await near(-420, 240) }, cell: (v) => assert.equal(v, '中心主题 · 2 个节点') },
    { id: ids[4], name: 'Markdown', ready: "!!document.querySelector('[contenteditable]')", write: async () => { await spot("document.querySelector('[contenteditable]')"); await type('灯塔计划') }, cell: (v) => assert.equal(v, '灯塔计划') },
    { id: ids[5], name: 'JSON', ready: 'document.body.innerText.length>0', write: async () => { await near(0, -60); await type('{"灯塔":1}') }, cell: (v) => assert.deepEqual(JSON.parse(v), { 灯塔: 1 }) },
  ]
  for (const { id, name, ready, write, cell, again } of each) {
    const n = await add(id, name)
    await open(n, ready); await write(); await wait(700); await shot(id); await save()
    cell((await row())[name])
    // It opens with what was saved, and closing it without a change asks nothing.
    const before = JSON.stringify(await row())
    await open(n, ready); await shot(id + '-again')
    if (again) assert.ok(await ext(again), name + ' is empty')
    await close()
    assert.equal(JSON.stringify(await row()), before)
    assert.equal(frames().length, 1, 'the page of the editor is gone')
  }
  await shot('all')
  // The page of an extension knows its cell and nothing else of the project.
  await open(4, canvas)
  const refused = await ext(`Promise.all([['dataEngine.queryRecords',{tableNodeId:'x'}],['listTables',{}],['getGoCredential',{}],['mintShareToken',{nodeId:'x'}],['openModal',{pluginId:'xinghan.mindmap',view:'field-editor'}],['doc.load',{nodeId:'x'}]].map(([m,args],i)=>new Promise(done=>{const id=5e9+i;addEventListener('message',e=>{if(e.data.id===id)done(e.data.error?'no':'yes '+m)});parent.postMessage({type:'ui/'+m,id,args},'*')})))`)
  assert.deepEqual(refused, Array(6).fill('no'))
  await close(); await wait(300)

  // Over the whole window and back, with what was drawn and not saved yet.
  await open(4, canvas); await rectangle(); await draw(box.map(([x, y]) => [x + 60, y - 120])); await wait(500)
  const status = () => run("document.querySelector('.plugin-dialog-status')?.innerText"), covers = () => run("(r=>r.width===innerWidth&&r.height===innerHeight)(document.querySelector('.plugin-dialog').getBoundingClientRect())")
  assert.match(await status(), /未保存/); await click(run, '.plugin-dialog-fill'); await until(covers, 'over everything'); await wait(900); await shot('wide')
  await click(run, '.plugin-dialog-fill'); await until(async () => !(await covers()), 'and back'); await wait(600); await shot('narrow')
  // A smaller window, with the conversation beside the tables: still in the middle, and nothing outside it.
  await web.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1040, height: 700, deviceScaleFactor: 1, mobile: false })
  await until(() => run("(r=>r.width<innerWidth*.93&&Math.abs(r.x*2+r.width-innerWidth)<2&&Math.abs(r.y*2+r.height-innerHeight)<2)(document.querySelector('.plugin-dialog').getBoundingClientRect())"), 'it fits a smaller window'); await wait(900); await shot('small')
  await web.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 2000, height: 1000, deviceScaleFactor: 1, mobile: false }); await wait(900)
  assert.match(await status(), /未保存/)
  // Every way out asks first, above the editor. Staying keeps the drawing.
  await click(run, '.plugin-dialog-close'); await until(() => run("!!document.querySelector('.confirm-dialog')"), 'it asks'); await shot('unsaved')
  await click(run, "([...document.querySelectorAll('.confirm-dialog button')][0])"); await wait(300); assert.match(await status(), /未保存/)
  await click(run, named('.plugin-dialog-action', '取消')); await until(() => run("!!document.querySelector('.confirm-dialog')"), 'it asks again')
  await click(run, '.confirm-dialog .confirm-go'); await until(gone, 'given up'); await wait(400)
  assert.equal((await row())['画板'], '1 个图形')

  // Files of its own kind.
  const newFile = async (kind) => { await click(run, '.project-home'); await press(table, '[data-testid=bohu-new-more]'); await wait(300); await shot('files'); await click(table, `[data-testid="bohu-new-${kind}"]`); await until(() => table("!!document.querySelector('[data-testid=bohu-new-name]')"), 'its name'); await wait(400); await table("(document.querySelector('[data-testid=bohu-new-name]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})),1)") }
  await newFile('xinghan.whiteboard::board')
  await until(() => ext(canvas), 'the whiteboard as a file'); await wait(2000)
  await rectangle(); await draw(); await wait(300); await shot('file')
  // Left at once, long before it would save by itself.
  const home = await run("(r=>[r.x+r.width/2,r.y+r.height/2])(document.querySelector('.project-home').getBoundingClientRect())")
  await tap(...home); await wait(1200); await shot('home')
  const tree = () => table("fetch(bohu.server.url('controller/file/getFileTree'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:decodeURIComponent(location.hash.match(/projects\\/([^?/]+)/)[1])})}).then(r=>r.text())")
  assert.ok((await tree()).includes('xinghan.whiteboard::board'))
  // Its program has it, whatever the page still holds.
  const content = await table(`(async()=>{const projectId=decodeURIComponent(location.hash.match(/projects\\/([^?/]+)/)[1]),ask=(name,body)=>fetch(bohu.server.url('controller/file/'+name),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectId,...body})}).then(r=>r.json()),find=n=>n?.fileType==='xinghan.whiteboard::board'?n:Object.values(n??{}).filter(v=>v&&typeof v==='object').map(find).find(Boolean),node=find(await ask('getFileTree',{}));return JSON.stringify(await ask('getFileContent',{filePath:node.id}))})()`)
  assert.match(content, /rectangle/)

  // Switched off: the cell keeps its words, and opening it offers to turn it on again.
  const enable = (on) => run(`window.desktop.plugins.list().then(l=>{const p=l.find(p=>p.key==='user:${ids[1]}');return window.desktop.plugins.enable(p.key,${on},p.permissions,{opens:p.opens})}).then(()=>1)`)
  const back = async () => { await click(run, "([...document.querySelectorAll('.wb-tab-row [role=tab]')].find(t=>t.innerText.trim()==='表格 1'))"); await wait(1200) }
  // While somebody is drawing: what is open can still be saved.
  await back(); await open(4, canvas); await rectangle(); await draw(box.map(([x, y]) => [x + 80, y + 60])); await wait(400)
  await enable(false); await wait(1500)
  assert.match(await status(), /未保存/)
  await save(); assert.equal((await row())['画板'], '2 个图形')
  await wait(600); await shot('off')
  await tap(985, 140, 2)
  await until(() => run("document.querySelector('.confirm-dialog')?.innerText.includes('启用「画板」吗')"), 'turn on again'); await shot('turn-on')
  // Not now: the drawing is not shown as text that could be broken.
  await click(run, named('.confirm-dialog button', '取消')); await wait(700); assert.ok(await gone() && await table("!document.querySelector('[data-plugin-modal]')"))
  await tap(985, 140, 2); await until(() => run("!!document.querySelector('.confirm-dialog')"), 'asked again')
  await click(run, '.confirm-dialog .confirm-go')
  await until(() => ext(canvas), 'and it opens'); await close()
  // One that is only text can be edited without its extension, in the same dialog.
  const json = (on) => run(`window.desktop.plugins.list().then(l=>{const p=l.find(p=>p.key==='user:${ids[5]}');return window.desktop.plugins.enable(p.key,${on},p.permissions,{opens:p.opens})}).then(()=>1)`), plain = async () => {
    await tap(1585, 140, 2); await click(run, named('.confirm-dialog button', '取消')); await until(() => run("!!document.querySelector('.plugin-dialog textarea')"), 'as text')
    const off = await run("(r=>[r.x+r.width/2-innerWidth/2,r.y+r.height/2-innerHeight/2])(document.querySelector('.plugin-dialog').getBoundingClientRect())"); assert.ok(off.every((n) => Math.abs(n) < 1)); assert.ok(await table("!document.querySelector('[data-plugin-modal]')"))
  }
  await wait(500); await json(false); await wait(1200); await plain(); await wait(300); await shot('text')
  assert.match(await run("document.querySelector('.plugin-dialog>header').innerText"), /JSON[\s\S]*缺少插件「JSON」/)
  assert.equal(await run("document.activeElement.value"), await run("document.querySelector('.plugin-dialog textarea').value"), 'one can type at once')
  await key('End', 35); await type(' '); await until(async () => /未保存/.test(await status()), 'text changed'); await shot('text-changed')
  await click(run, '.plugin-dialog-close'); await click(run, '.confirm-dialog button'); await wait(200)
  await run("(e=>{e.select()})(document.querySelector('.plugin-dialog textarea'))"); await type('{"灯塔":2}'); await wait(200); await save()
  assert.deepEqual(JSON.parse((await row()).JSON), { 灯塔: 2 })
  await plain(); await run("document.querySelector('.plugin-dialog').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))"); await until(gone, 'nothing to ask'); await json(true); await wait(800)
  // Removed: the same with installing.
  require('electron').shell.trashItem = async (path) => rmSync(path, { recursive: true })
  await run(`window.desktop.plugins.remove('user:${ids[1]}').then(()=>1)`); await wait(1200)
  assert.equal((await row())['画板'], '2 个图形')
  await tap(985, 140, 2)
  await until(() => run("!!document.querySelector('.use-dialog .offer-consent')"), 'offered again'); await click(run, '.use-dialog button.primary')
  await until(() => ext(canvas), 'and it opens again', 500); await wait(1000); await shot('reinstalled')
  await close(); await wait(300)

  // On a phone, over the network.
  await run('window.desktop.phone.enable(true)')
  let link; await until(async () => (link = (await run('window.desktop.phone.status()')).link), 'address for the phone')
  phone = new BrowserWindow({ show: false, width: 390, height: 844, webPreferences: { partition: 'phone', backgroundThrottling: false } })
  const there = phone.webContents, onPhone = (code) => there.executeJavaScript(code)
  there.on('console-message', (e) => { if (e.level === 'error' || /Content Security|Refused/.test(e.message)) said.push('phone: ' + e.message.slice(0, 300)) })
  there.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1')
  await there.loadURL('about:blank'); there.debugger.attach('1.3')
  await there.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  void there.loadURL(link).catch(() => {})
  await until(async () => (await run('window.desktop.phone.status()')).requests.length, 'pairing')
  await run('window.desktop.phone.status().then(s=>window.desktop.phone.answer(s.requests[0].id,true))')
  await until(() => onPhone("!!document.querySelector('.phone-tabs')"), 'phone')
  await onPhone("document.querySelector('.phone-tabs [data-tab=canvas]').click()")
  await until(() => on(outer(there), "(document.body?.innerText ?? '').trim().length>20"), 'the table on the phone', 600); await wait(2500)
  const phoneShot = async (name) => { if (process.env.BOHU_TEST_SHOT) writeFileSync(join(process.env.BOHU_TEST_SHOT, `tables-${theme}-phone-${name}.png`), (await there.capturePage(undefined, { stayHidden: true })).toPNG()) }
  await phoneShot('list')
  assert.match(await on(outer(there), 'document.body.innerText'), /2 个图形/)
  assert.doesNotMatch(await on(outer(there), 'document.body.innerText'), /"summary"/)
  const touch = async (x, y, type = 'mousePressed') => there.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
  await on(outer(there), "([...document.querySelectorAll('*')].filter(e=>!e.childElementCount&&e.innerText?.includes('2 个图形')).at(-1).click(),1)")
  await until(() => on(outer(there), "!!document.querySelector('[data-testid=drawer-plugin-field-edit]')"), 'the row on the phone'); await wait(800); await phoneShot('row')
  await on(outer(there), "(document.querySelector('[data-testid=drawer-plugin-field-edit]').click(),1)")
  await until(() => on(inner(there), canvas), 'the whiteboard on the phone'); await wait(2500); await phoneShot('editor')
  assert.match(inner(there).url, /^http:\/\/[^/]+\/plugin\/[a-f0-9]{48}\/[a-f0-9]{48}\/ui\//)
  const pick = await on(inner(there), "(r=>[r.x+r.width/2,r.y+r.height/2])(document.querySelector('[data-testid=toolbar-ellipse]').parentElement.getBoundingClientRect())")
  const offset = await onPhone("(r=>[r.x,r.y])(document.querySelector('.plugin-dialog iframe').getBoundingClientRect())"), at = ([x, y]) => [x + offset[0], y + offset[1]]
  await touch(...at(pick)); await touch(...at(pick), 'mouseReleased'); await wait(500)
  const path = Array.from({ length: 10 }, (_, i) => at([60 + 12 * i, 330 + 10 * i]))
  await touch(...path[0]); for (const p of path.slice(1)) { await touch(...p, 'mouseMoved'); await wait(30) } await touch(...path.at(-1), 'mouseReleased'); await wait(700); await phoneShot('drawn')
  // Going back asks as well, and the drawing stays.
  await onPhone('history.back()'); await until(() => onPhone("!!document.querySelector('.confirm-dialog')"), 'going back asks'); assert.ok(await onPhone("!document.documentElement.dataset.turn"), 'nothing slides away'); await phoneShot('back')
  await onPhone("document.querySelector('.confirm-dialog button').click()"); await wait(500)
  await onPhone("([...document.querySelectorAll('.plugin-dialog-action')].find(b=>b.innerText.trim()==='保存').click(),1)")
  await until(() => onPhone("!document.querySelector('.plugin-dialog')"), 'saved on the phone')
  await until(async () => (await row())['画板'] === '3 个图形', 'and it is on the computer')
  const odd = [...new Set(said)].filter((s) => !/esm\.sh|ResizeObserver|Electron Security Warning/.test(s))
  assert.deepEqual(odd, [])
  // To open the same project in the other editions of Xinghan.
  if (process.env.BOHU_TEST_KEEP) cpSync(join(tmp, '拍摄排期'), process.env.BOHU_TEST_KEEP, { recursive: true })
  console.log('PASS ' + theme + ': five installed from a new column, written, read again, sealed off, files, off and on, removed, installed again, on a phone')
}
const fail = async (error) => { console.error('FAIL at: ' + step, error, [...new Set(said)].slice(0, 12)); if (process.env.BOHU_TEST_SHOT) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'tables-failed.png'), (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG()); app.exit(1) }
setTimeout(() => void fail(Error('Test timed out')), 360000)
process.on('exit', () => { for (const pid of programs()) try { process.kill(pid) } catch { /* Gone meanwhile. */ } rmSync(tmp, { recursive: true, force: true }) })
app.on('window-all-closed', () => {})
app.once('browser-window-created', (_event, made) => {
  win = made
  win.hide(); win.setSize(1440, 900)
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test().then(() => app.quit(), fail))
})
server.listen(0, '127.0.0.1', () => {
  const about = { xinghan: ['星汉多维表格', '像数据库一样管理内容的表格', '#2f7cf6'] }
  process.env.BOHU_PLUGIN_OFFERS = JSON.stringify(ids.map((id) => { const m = JSON.parse(readFileSync(join(cdn, id, id, 'plugin.json'), 'utf8')), [name, text, color] = about[id] ?? [m.name, m.description, m.look.color]
    return { id, name, about: text, color, icon: readFileSync(join(cdn, id, id, 'icon.svg'), 'utf8').replaceAll('currentColor', color), origin: `http://127.0.0.1:${server.address().port}/${id}/`, publicKey, ...(m.extends && { extends: [...new Set(m.extends.map((e) => e.point))] }) } }))
  require('../out/main/index.js')
})
