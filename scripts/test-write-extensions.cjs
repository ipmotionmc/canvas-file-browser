// npm run build && BOHU_TABLES_OUT=<tools/bohu-plugin/out of Xinghan> node_modules/.bin/electron scripts/test-write-extensions.cjs
// A new kind of column for the tables of Xinghan, from the form to the real table: what it begins with, the page to try it,
// the check, the address for a browser, and mistakes that are told. BOHU_TEST_MOVED=<folder> also opens sources that were
// moved from the desktop edition (extensions.mjs --from). BOHU_TEST_SHOT=<folder> keeps pictures, BOHU_TEST_THEME=dark.
const { app, nativeTheme, dialog, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tables = join(process.env.BOHU_TABLES_OUT || '', process.platform + '-' + process.arch, 'xinghan'), moved = process.env.BOHU_TEST_MOVED
if (!existsSync(join(tables, 'points/field/try.html'))) { console.error('BOHU_TABLES_OUT needs the built plugin (tools/bohu-plugin/build.mjs)'); process.exit(1) }
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-write-'))), profile = join(tmp, 'profile'), root = join(tmp, '灯塔短片'), home = join(tmp, 'home'), places = join(home, '唐伯虎插件')
for (const dir of [root, home]) mkdirSync(dir, { recursive: true })
cpSync(tables, join(profile, 'plugins/xinghan'), { recursive: true })
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
process.env.HOME = process.env.USERPROFILE = home
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide(); app.commandLine.appendSwitch('lang', 'zh-CN')
const theme = process.env.BOHU_TEST_THEME || 'light'; nativeTheme.themeSource = theme

let step = 'start', win
async function test() {
  const web = win.webContents, run = (code, c = web) => c.executeJavaScript(code)
  const frames = (c = web) => c.mainFrame.framesInSubtree.filter((f) => /\/ui\//.test(f.url)), on = async (frame, code) => frame && Promise.race([frame.executeJavaScript(code), wait(4000)])
  const inner = (c = web) => frames(c).filter((f) => !f.parent?.url.includes('#check') && /[a-f0-9]{48}\/[a-f0-9]{48}\/ui\//.test(f.url)).at(-1)
  /** Pages that were opened before stay loaded, so the one in front is asked for by what it tries. */
  let tried = '便签'
  const trying = async (c = web) => { for (const f of frames(c).filter((f) => f.url.includes('/points/field/try.html') && !f.url.includes('#check'))) if (await f.executeJavaScript(`document.querySelector('h1')?.innerText===${JSON.stringify('试用「' + tried + '」')}`).catch(() => false)) return f }
  const until = async (work, note, tries = 300) => { step = note; let why; for (let n = 0; n < tries; n++) { try { if (await Promise.race([Promise.resolve().then(work), wait(5000)])) return } catch (e) { why = e } await wait(50) } throw Error('Timeout: ' + note + ' ' + (why?.message ?? '')) }
  const shot = async (name, c = web) => { if (process.env.BOHU_TEST_SHOT) { await wait(600); writeFileSync(join(process.env.BOHU_TEST_SHOT, `write-${theme}-${name}.png`), (await c.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const named = (scope, text) => `([...document.querySelectorAll(${JSON.stringify(scope)})].find(b=>b.innerText.trim().startsWith(${JSON.stringify(text)})||b.getAttribute('aria-label')===${JSON.stringify(text)}))`
  const click = async (where, selector) => { const e = selector.startsWith('(') ? selector : `document.querySelector(${JSON.stringify(selector)})`; await until(() => where(`!!(${e})`), step + ', then ' + selector.slice(0, 120)); await where(`(${e}).click()`) }
  const set = (selector, value) => run(`(e=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector(${JSON.stringify(selector)}))`)
  const list = () => run('window.desktop.plugins.list()'), one = async (id) => (await list()).find((p) => p.scope === 'dev' && p.id === id)
  const checked = async (dir, wanted) => { const file = join(dir, '.bohu/dev/check.json'); rmSync(file, { force: true }); wanted?.(); await until(() => existsSync(file), 'the check of ' + dir.split('/').at(-1), 900); return JSON.parse(readFileSync(file, 'utf8')) }
  await until(() => run("!!document.querySelector('.plugin-line')"), 'client')
  await run("document.querySelector('.guide-close,.guide button[aria-label=关闭]')?.click()")
  const enable = (key) => run(`window.desktop.plugins.list().then(l=>{const p=l.find(p=>p.key===${JSON.stringify(key)});return window.desktop.plugins.enable(p.key,true,p.permissions,{opens:p.opens})}).then(()=>1)`)

  // Nothing to write for until the tables are there.
  assert.deepEqual(await run('window.desktop.plugins.writable()'), [])
  await enable('user:xinghan')
  assert.deepEqual((await run('window.desktop.plugins.writable()')).map((p) => [p.point, p.title]), [['xinghan/field', '字段']])

  // From the form.
  await run("document.querySelector('.plugin-line .plugin-all').click()"); await click(run, named('.plugin-start button', '让 Agent 写一个'))
  await click(run, named('.plugin-ways label', '星汉多维表格 · 字段')); await set('.plugin-build input:not([type=radio])', '便签'); await wait(200); await shot('form')
  await click(run, named('.plugin-build footer button', '建好，我自己写'))
  await until(async () => (await list()).some((p) => p.scope === 'dev'), 'made')
  const made = (await list()).find((p) => p.scope === 'dev'), dir = made.source
  assert.equal(made.state, 'on', made.problems.join()); assert.equal(dir, join(places, '便签'))
  assert.deepEqual(made.manifest.extends.map((e) => [e.point, e.title, e.data.name, e.data.typeKey]), [['xinghan/field', '便签', '便签', made.id]])
  assert.match(readFileSync(join(dir, '.bohu/dev/guide.md'), 'utf8'), /extends/)
  // It works as it is.
  const first = await checked(dir, () => writeFileSync(join(dir, 'plugin/note.txt'), '1'))
  assert.deepEqual(first.problems, []); assert.equal(first.ok, true); assert.match(first.notes.join('\n'), /空的格子：打开正常[\s\S]*只读：打开正常/)

  // The page to try it: written, saved, asked about, kept.
  // It belongs to the tables: not beside the plugins with a page of their own, but one step from its source and from theirs.
  const besides = () => run("(document.querySelector('.plugin-fold[aria-expanded=false]')?.click(),[...document.querySelectorAll('.plugin-items button')].map(b=>b.innerText.trim()))"); await besides(); await wait(200)
  assert.ok((await besides()).every((t) => !t.startsWith('便签')), 'not in the sidebar')
  // What one sees of its source is how it works, beside the conversation. The files are one step away.
  const canvas = () => run("(c=>!!c&&c.getClientRects().length>0&&!document.querySelector('.written-page:not([hidden])'))(document.querySelector('#stage'))")
  await until(() => run("!!document.querySelector('.written-page:not([hidden]) iframe')&&document.querySelector('.wb-conversation').getClientRects().length>0"), 'beside the conversation')
  await click(run, 'button[aria-label="看代码"]'); await until(canvas, 'its files'); await shot('code'); await click(run, '.wb-try'); await until(async () => !(await canvas()), 'and back')
  const page = async (code) => on(await trying(), code), edit = (code) => on(inner(), code)
  await until(() => page("document.querySelector('h1')?.innerText==='试用「便签」'"), 'the page to try it'); await shot('try')
  const dbl = async (row) => { await page(`document.querySelector('[data-row="${row}"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`); await until(() => edit("!!document.querySelector('textarea')&&!!window.xinghan"), 'the editor'); await wait(500) }
  const write = (text) => edit(`(b=>{b.value=${JSON.stringify(text)};b.dispatchEvent(new Event('input'))})(document.querySelector('textarea'))`)
  await dbl(0); await write('灯塔要在日落前拍'); await until(() => page("document.querySelector('.window header')?.innerText.includes('未保存')"), 'its title bar'); await shot('editor')
  await click(page, named('.window header button', '✕')); await until(() => page("!!document.querySelector('.ask')"), 'asks'); await click(page, named('.ask button', '继续编辑'))
  await click(page, named('.window header button', '保存')); await until(() => page("document.querySelector('[data-row=\"0\"]').innerText==='灯塔要在日落前拍'"), 'the cell')
  assert.deepEqual(JSON.parse(await page("document.querySelector('pre').innerText")), { text: '灯塔要在日落前拍', summary: '灯塔要在日落前拍' })

  // With the plugin it adds to.
  const details = async () => { await run("document.querySelector('.plugin-line .plugin-all').click()"); await wait(250); await run("(([...document.querySelectorAll('.plugin-center header button')].find(b=>b.innerText.includes('全部插件')))?.click(),1)"); await click(run, named('.plugin-card button', '星汉多维表格')); await until(() => run("!!document.querySelector('.plugin-extensions .plugin-write')"), 'what is added to it') }, rowOf = (name, text) => `([...[...document.querySelectorAll('.plugin-extensions li')].find(l=>l.innerText.startsWith(${JSON.stringify(name)}))?.querySelectorAll('button')??[]].find(b=>b.innerText.trim()===${JSON.stringify(text)}))`
  await details(); assert.match(await run("document.querySelector('.plugin-extensions').innerText"), /便签\s*开发中[\s\S]*继续开发[\s\S]*让 Agent 写一种字段/); await shot('details')
  await click(run, rowOf('便签', '继续开发')); await until(() => page("document.querySelector('h1')?.innerText==='试用「便签」'"), 'from there as well')

  // Somebody is trying it while the agent saves: nothing is taken away, and the new version comes once they are done.
  await dbl(2); await write('还在写'); writeFileSync(join(dir, 'plugin/ui/index.html'), readFileSync(join(dir, 'plugin/ui/index.html'), 'utf8').replace('placeholder="写点什么"', 'placeholder="新的提示"'))
  await until(() => run("document.querySelector('.written-page .plugin-note')?.innerText.includes('关掉正在试的这一格')"), 'the new version waits'); assert.equal(await edit("document.querySelector('textarea').value"), '还在写'); await shot('waiting')
  await click(page, named('.window header button', '保存')); await until(() => run("!document.querySelector('.written-page .plugin-note')"), 'and comes by itself'); await until(() => page("document.querySelector('[data-row=\"2\"]')?.innerText==='还在写'"), 'with what was saved')
  await dbl(3); assert.equal(await edit("document.querySelector('textarea').placeholder"), '新的提示'); await click(page, named('.window header button', '✕')); await wait(500)

  // Mistakes are named, where the agent reads them and where the user sees them.
  const html = join(dir, 'plugin/ui/index.html'), good = readFileSync(html, 'utf8')
  const early = await checked(dir, () => writeFileSync(html, good.replace('box.focus()', "xinghan.ask('resolveModal',{value:'x'}).catch(()=>{});nowhere()")))
  assert.equal(early.ok, false); assert.match(early.problems.join('\n'), /resolveModal 少了一层/); assert.match(early.problems.join('\n'), /nowhere is not defined/)
  const manifest = join(dir, 'plugin/plugin.json'), right = readFileSync(manifest, 'utf8')
  const format = await checked(dir, () => { writeFileSync(html, good); writeFileSync(manifest, right.replace('"baseType": "text"', '"baseType": "json"')) })
  assert.match(format.problems.join('\n'), /xinghan\/field「便签」/)
  const missing = await checked(dir, () => writeFileSync(manifest, right.replace('"view": "editor"', '"view": "other"')))
  assert.match(missing.problems.join('\n'), /写了界面 other/)
  assert.equal((await checked(dir, () => writeFileSync(manifest, right))).ok, true)

  // The same page in any browser, where an agent looks at it.
  const url = await run(`window.desktop.plugins.devUrl(${JSON.stringify(made.key)})`), other = new BrowserWindow({ show: false, width: 900, height: 760, webPreferences: { partition: 'browser', backgroundThrottling: false } }), there = other.webContents
  const out = []; there.on('console-message', (e) => { if (e.level === 'error') out.push(e.message) })
  await other.loadURL(url)
  await until(async () => on(await trying(there), "document.querySelector('h1')?.innerText==='试用「便签」'"), 'in a browser')
  await on(await trying(there), "document.querySelector('[data-row=\"1\"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
  await until(() => on(inner(there), "!!document.querySelector('textarea')&&bohu.storage.set('a',1).then(()=>bohu.storage.get('a')).then(v=>v===1)"), 'the editor there, with its own storage'); await shot('browser', there)
  // The page around it cannot read the secret of the editor.
  assert.equal(await on(await trying(there), `fetch(${JSON.stringify(inner(there).url.replace(/ui\/.*$/, 'ui/bohu.js'))}).then(r=>r.status,()=>'no')`), 'no')
  await on(inner(there), "xinghan.save({text:'浏览器里写的',summary:'浏览器里写的'})&&1"); await until(async () => on(await trying(there), "document.querySelector('[data-row=\"1\"]').innerText==='浏览器里写的'"), 'saved there')
  assert.deepEqual(out.filter((m) => !/Failed to fetch|Content Security|blocked by/.test(m)), [])
  other.destroy()

  // In the real tables, at once.
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: join(tmp, '拍摄排期') })
  await click(run, '.open-project'); await click(run, '.canvas-menu [data-command^="of:"]'); await click(run, '.canvas-menu [data-command="project:xinghan/base"]')
  const grid = () => frames().find((f) => f.parent === web.mainFrame && f.url.includes('/ui/ui/index.html') && !/[a-f0-9]{48}\/[a-f0-9]{48}\/ui\//.test(f.url)), table = (code) => on(grid(), code)
  await until(() => table("!!document.querySelector('canvas,[role=grid]')"), 'table', 900); await wait(1200)
  web.debugger.attach('1.3')
  await web.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 2000, height: 1000, deviceScaleFactor: 1, mobile: false })
  await click(run, "([...document.querySelectorAll('button')].find(b=>/最大化|展开工作区|全屏/.test(b.title+b.getAttribute('aria-label'))))"); await wait(1200)
  const tap = async (x, y, times = 1) => { for (let n = 1; n <= times; n++) for (const type of ['mousePressed', 'mouseReleased']) await web.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: n }) }
  const press = async (selector) => { await until(() => table(`!!document.querySelector(${JSON.stringify(selector)})`), selector); await table(`(e=>{const o={bubbles:true,cancelable:true,composed:true,button:0,pointerId:1,isPrimary:true,pointerType:'mouse'};e.dispatchEvent(new PointerEvent('pointerdown',{...o,buttons:1}));e.dispatchEvent(new PointerEvent('pointerup',o));e.click()})(document.querySelector(${JSON.stringify(selector)}))`) }
  await tap(933, 104); await press('[data-testid=field-type-trigger]'); await until(() => table("!!document.querySelector('[data-testid=field-type-write]')"), 'writing one is offered'); assert.match(await table("document.querySelector('[data-value^=\"plugin:\"]').innerText"), /便签\s*开发中/); await shot('picker')
  await click(table, `[data-value="plugin:${made.id}:${made.id}"]`); await click(table, "([...document.querySelectorAll('button')].find(b=>b.innerText.startsWith('添加字段')))")
  await until(() => table("!document.querySelector('[data-testid=field-type-trigger]')"), 'added'); await wait(700)
  await tap(985, 140, 2); await until(() => run("!!document.querySelector('.plugin-dialog iframe')"), 'the real dialog'); await until(() => edit("!!document.querySelector('textarea')"), 'in it'); await wait(900)
  await write('真的表格'); await until(() => run("document.querySelector('.plugin-dialog-status')?.innerText==='未保存'"), 'its status'); await shot('real'); await click(run, named('.plugin-dialog-action', '保存')); await until(() => run("!document.querySelector('.plugin-dialog')"), 'saved'); await wait(700)
  const ask = (tool, input) => table(`fetch(bohu.server.url('bohu/agent/${tool}'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(${JSON.stringify({ input })})}).then(r=>r.json())`)
  // The agent knows what such a cell holds, and can fill it.
  const column = (await ask('describe_table', { table: '表格 1' })).value.fields?.find((f) => f.name === '便签') ?? (await ask('describe_table', { table: '表格 1' })).value.columns?.find((f) => f.name === '便签')
  assert.equal(column.type, 'json'); assert.match(column.format, /summary/); assert.ok(!column.read_only)
  const rows = (await ask('query_rows', { table: '表格 1' })).value.rows; assert.deepEqual(rows[0].values['便签'], { text: '真的表格', summary: '真的表格' })
  const bad = await ask('update_rows', { table: '表格 1', rows: [{ id: rows[1].id, values: { 便签: { text: 'Agent' } } }] }); assert.match(JSON.stringify(bad), /要有 summary/)
  const fine = await ask('update_rows', { table: '表格 1', rows: [{ id: rows[1].id, values: { 便签: { text: 'Agent 写的\n第二行', summary: 'Agent 写的' } } }] }); assert.ok(fine.change, JSON.stringify(fine))
  await wait(900); await tap(985, 176, 2); await until(() => edit("document.querySelector('textarea')?.value==='Agent 写的\\n第二行'"), 'what the agent wrote opens'); await shot('agent'); await click(run, '.plugin-dialog-close'); await until(() => run("!document.querySelector('.plugin-dialog')"), 'closed'); await wait(900)
  // From the list of types to the form, with the kind chosen.
  await tap(1083, 104); await press('[data-testid=field-type-trigger]'); await click(table, '[data-testid=field-type-write]')
  await until(() => run("document.querySelector('.plugin-ways label:has(:checked)')?.innerText.includes('星汉多维表格 · 字段')"), 'the form from there'); await shot('from-tables')

  // To its source from the tables, and back to them.
  await details(); await click(run, rowOf('便签', '继续开发')); await until(() => page("document.querySelector('h1')?.innerText==='试用「便签」'"), 'its source again'); await wait(600); await shot('from-project')
  // Without the tables there is nothing to try it in, and it comes back with them.
  await run("window.desktop.plugins.enable('user:xinghan',false).then(()=>1)"); await wait(900); await enable('user:xinghan'); await until(() => page("document.querySelector('h1')?.innerText==='试用「便签」'"), 'with the tables again')
  // Installed from there, after being asked.
  await click(run, '.written-install'); await until(() => run("document.querySelector('.written-page .plugin-installing')?.innerText.includes('读写用到它的那一格')"), 'what it may do'); await shot('install'); await click(run, '.written-page .plugin-installing button.primary')
  await until(() => run("document.querySelector('.written-install')?.disabled&&document.querySelector('.written-install').innerText.trim()==='已安装'"), 'installed'); assert.equal((await list()).find((p) => p.key === 'user:' + made.id)?.state, 'on')
  await details(); assert.ok(!(await run("document.querySelector('.plugin-extensions').innerText")).includes('开发中'), 'finished'); await click(run, rowOf('便签', '继续开发')); await until(() => run("!!document.querySelector('.written-back')"), 'its source')
  await click(run, named('.written-back', '回到「拍摄排期」')); await until(() => table("!!document.querySelector('canvas,[role=grid]')"), 'the tables again', 600); await until(() => run("!document.querySelector('.written-page')"), 'and not the source')

  // Sources that were moved from the desktop edition.
  for (const name of moved ? readdirSync(moved).filter((n) => !n.startsWith('.')) : []) {
    const at = join(places, name); cpSync(join(moved, name), at, { recursive: true })
    const key = await run(`window.desktop.plugins.link(${JSON.stringify(at)})`); await enable(key)
    const result = await checked(at, () => writeFileSync(join(at, 'plugin/note.txt'), '1')); console.log(name, JSON.stringify(result.problems), result.notes.join(' | ').replace(/\n/g, ' ').slice(0, 260))
    assert.equal(result.ok, true)
    assert.ok((await besides()).every((t) => !t.startsWith(name)))
    tried = name; await details(); await click(run, rowOf(name, '继续开发')); await until(() => page(`document.querySelector('h1')?.innerText.includes('试用')`), name + ' to try'); /* The sources are looked through once more after a new one. */ await wait(2200)
    await page("document.querySelector('[data-row=\"0\"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))"); await until(() => edit('document.body.innerText.trim().length>0'), name + ' opens'); await wait(700); await shot('moved-' + name)
    await page("document.querySelector('.over')?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))"); await wait(200)
  }
  console.log('PASS ' + theme + ': form, starter, try, code, waiting, mistakes, browser, real table, agent, from the tables, installed' + (moved ? ', moved' : ''))
}
const fail = async (error) => { console.error('FAIL at: ' + step, error); if (process.env.BOHU_TEST_SHOT) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'write-failed.png'), (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG()); app.exit(1) }
setTimeout(() => void fail(Error('Test timed out')), 420_000)
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }))
app.on('window-all-closed', () => {})
app.once('browser-window-created', (_event, made) => {
  win = made
  win.hide(); win.setSize(1440, 900)
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test().then(() => app.quit(), fail))
})
require('../out/main/index.js')
