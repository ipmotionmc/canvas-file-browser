// npm run build && node_modules/.bin/electron scripts/test-plugin-cloud.cjs
// Our plugins from a server of its own, the way people get them. A new profile has none: files open the ordinary way and
// say which plugin could open them. One that was used in an earlier version comes by itself once there is a connection. New
// versions arrive in the background, an open page is left alone, and a plugin of the user does not get the rights of ours.
// Prints how long opening takes. BOHU_TEST_SHOT=<folder> keeps pictures, BOHU_TEST_THEME=dark takes them in the dark.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const own = require('./own-plugins.cjs')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-plugin-cloud-'))), profile = join(tmp, 'profile'), root = join(tmp, '项目')
for (const dir of [profile, root, join(root, '一.cut'), join(root, '二.cut'), join(profile, 'plugin-data/webpage'), join(profile, 'plugin-runtime/builtin/cut')]) mkdirSync(dir, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.commandLine.appendSwitch('lang', 'zh-CN')
app.dock?.hide()
if (process.env.BOHU_TEST_THEME) require('electron').nativeTheme.themeSource = process.env.BOHU_TEST_THEME
writeFileSync(join(root, '对白.srt'), '1\n00:00:01,000 --> 00:00:03,000\n你好\n')
writeFileSync(join(root, '分镜.csv'), '镜号,画面\n01,海边\n02,灯塔\n')
writeFileSync(join(root, '页面.html'), '<h1>你好</h1>')
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
// Left by an earlier version, where the plugin came with the application: it was used, and then switched off.
writeFileSync(join(profile, 'plugin-data/webpage/storage.json'), '{"online":["project:页面.html"]}')
writeFileSync(join(profile, 'plugins.json'), JSON.stringify({ version: 1, enabled: {}, disabled: ['builtin:webpage'], plain: [] }))
const place = join(tmp, 'own'), { publicKey, cdn, files } = own.publish(place)

let step = '', server
// The view menu, and the list in it.
const listView = "(async()=>{document.querySelector('.view-choice').click();for(let i=0;i<80;i++){const b=document.querySelector('.canvas-menu [data-command=list]');if(b)return b.click();await new Promise(r=>setTimeout(r,25))}})()"
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note, tries = 400) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([work(), wait(3000)])) return; await wait(20) } throw Error('Timeout: ' + note) }
  const shown = '.plugin-page:not([hidden])'
  const frame = async () => { const src = await run(`document.querySelector('${shown} iframe')?.src ?? ''`); return web.mainFrame.framesInSubtree.find((f) => src && f.url.split('?')[0] === src.split('?')[0]) }
  const at = async (code) => (await frame())?.executeJavaScript(code).catch(() => undefined)
  const item = (name) => `document.querySelector('.directory button.directory-entry[title="${name}"]')`
  // A project that is still being restored puts back its own view.
  const list = async () => { for (let n = 0; n < 5 && !await run("!!document.querySelector('.directory')"); n++) { await run(listView); await wait(300) } }
  const choose = async (name) => {
    await list()
    await until(() => run('!!' + item(name)), 'listed ' + name)
    await run(item(name) + ".dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
  }
  const open = async (name, ready) => {
    await list()
    await until(() => run('!!' + item(name)), 'listed ' + name)
    const begin = performance.now()
    await choose(name)
    await until(() => run(`document.querySelector('${shown}')?.getAttribute('aria-label').endsWith('${name}') ?? false`), 'opened ' + name)
    await until(() => at(ready), 'ready ' + name)
    return Math.round(performance.now() - begin)
  }
  const close = async (name) => { await run(`[...document.querySelectorAll('.wb-tab')].find(t=>t.querySelector('[aria-label="${name}"]')).querySelector('button:not([role=tab])').click()`); await until(() => run(`!document.querySelector('.plugin-page[aria-label$="${name}"]')`), 'closed ' + name) }
  const plugins = () => run('window.desktop.plugins.list()')
  const version = async (id) => (await plugins()).find((p) => p.key === 'builtin:' + id)?.manifest.version
  const offers = async () => Object.fromEntries((await run('window.desktop.plugins.offers()')).map((o) => [o.id, o]))
  const check = () => run('window.desktop.plugins.checkOffers().then(()=>1)')
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { web.invalidate(); await web.capturePage(); await wait(600); writeFileSync(join(process.env.BOHU_TEST_SHOT, `plugin-cloud-${process.env.BOHU_TEST_THEME ?? 'light'}-${name}.png`), (await web.capturePage()).toPNG()) } }
  const editor = '!!globalThis.bohuCut?.ready', cues = "document.querySelectorAll('.cue').length===1", table = 'typeof started!=="undefined" && started'
  const page = () => run("[...document.querySelectorAll('.wb-side button, .wb button')].find(b=>/^(插件|Plugins)$/.test(b.textContent.trim())).click()")
  const back = () => run("document.querySelector('.plugin-center header button').click()")
  const card = (name) => `[...document.querySelectorAll('.plugin-card')].find(c=>c.querySelector('.plugin-card-head').textContent.includes('${name}'))`
  const hint = () => run("document.querySelector('.plugin-hint span')?.textContent ?? ''")

  // Nothing is here and nobody answers. Everything opens the ordinary way.
  await until(() => run("!!document.querySelector('.view-choice') && !!document.querySelector('#stage')"), 'workbench')
  assert.deepEqual(await plugins(), [])
  assert.deepEqual(Object.values(await offers()).map((o) => [o.id, !!o.official, o.installed, !!o.pending, o.unavailable]), [['cut', true, false, false, 'offline'], ['table', true, false, false, 'offline'], ['subtitles', true, false, false, 'offline'], ['webpage', true, false, true, 'offline']])
  assert.ok(!existsSync(join(profile, 'plugin-runtime/builtin')), 'the copy of an earlier version is gone')
  await choose('分镜.csv')
  await until(() => run("document.querySelector('.wb-preview .cm-content')?.textContent.includes('灯塔') ?? false"), 'table as text')
  assert.equal(await hint(), '', 'nothing to offer yet')
  await page()
  await until(() => run(`${card('网页')}?.textContent.includes('连上网络后会自动装好') ?? false`), 'what is missing is explained')
  await shot('offline')
  await back()

  // There is a connection. What was used before comes back as it was, the others wait to be asked for.
  server.state.online = true
  await check()
  await until(async () => await version('webpage') === '0.1.0', 'used before')
  assert.deepEqual((await plugins()).map((p) => [p.key, p.state]), [['builtin:webpage', 'off']])
  assert.deepEqual(server.asked.filter((name) => name.endsWith('.tgz')), ['webpage/0.1.0.tgz'])
  await run("window.desktop.plugins.enable('builtin:webpage',true)")
  // The list of files reads itself again.
  await wait(500)
  await open('页面.html', "document.getElementById('net')?.ariaPressed==='true'")
  await close('页面.html')

  // A plugin of the user under the name of ours, with everything ours has in its manifest.
  const manifest = JSON.parse(readFileSync(join(files, 'cut/plugin.json'), 'utf8'))
  manifest.views[0].bare = true
  cpSync(join(files, 'cut'), join(tmp, 'mine'), { recursive: true })
  writeFileSync(join(tmp, 'mine/plugin.json'), JSON.stringify(manifest))
  cpSync(join(tmp, 'mine'), join(profile, 'plugins/cut'), { recursive: true })
  await until(async () => (await plugins()).some((p) => p.key === 'user:cut' && p.state === 'off'), 'found')
  await run("window.desktop.plugins.enable('user:cut',true,['project:read'],{opens:['*.cut/']})")
  const granted = await run(`window.desktop.plugins.open('user:cut','main',${JSON.stringify(join(root, '一.cut'))})`)
  assert.deepEqual([granted.bare, granted.origin], [undefined, undefined], 'no rights of ours')
  assert.equal((await offers()).cut.installed, false)
  await run("window.desktop.plugins.enable('user:cut',false)")
  rmSync(join(profile, 'plugins/cut'), { recursive: true })
  await until(async () => !(await plugins()).some((p) => p.id === 'cut'), 'gone')

  // From the file to the plugin: the hint, the permissions, one click.
  await choose('分镜.csv')
  await until(async () => await hint() === '「CSV 表格」可以打开这个文件', 'hint')
  await shot('hint')
  await run("document.querySelector('.plugin-hint .primary').click()")
  await until(() => run(`${card('CSV 表格')}?.querySelectorAll('.plugin-permissions li').length===3`), 'permissions')
  assert.match(await run(`${card('CSV 表格')}.textContent`), /\*\.csv、\*\.tsv/)
  assert.equal(await version('table'), undefined)
  await shot('install')
  await run(card('CSV 表格') + ".querySelector('.offer-consent .primary').click()")
  await until(async () => await version('table') === '1.0.1', 'installed')
  await until(() => run(`!!${card('CSV 表格')}?.querySelector('[role=switch][aria-checked=true]')`), 'as a plugin')
  await shot('plugins')
  await back()
  await until(() => run(`document.querySelector('${shown}')?.getAttribute('aria-label').endsWith('分镜.csv') ?? false`), 'the open file moves to it')
  await until(() => at(table), 'table')
  assert.equal(await hint(), '')
  await close('分镜.csv')
  // A folder says so where its content is shown.
  await choose('一.cut')
  await until(async () => await hint() === '「剪辑台」可以打开这个文件夹', 'hint for a folder')
  await run("document.querySelector('.plugin-hint button[aria-label=不再提示]').click()")
  await until(async () => await hint() === '', 'not again')
  for (const id of ['cut', 'subtitles']) {
    const { version, permissions, opens } = (await offers())[id]
    await run(`window.desktop.plugins.installOffer(${JSON.stringify(id)},${JSON.stringify({ version, permissions, opens })})`)
  }
  await wait(500)
  await run(`document.querySelector('.location-path button, .location-trail button, .wb-crumbs button')?.click()`)
  const opening = { cut: [], table: [], subtitles: [], webpage: [] }
  for (let n = 0; n < 3; n++) for (const [id, name, ready] of [['cut', '一.cut', editor], ['table', '分镜.csv', table], ['subtitles', '对白.srt', cues], ['webpage', '页面.html', "!!document.querySelector('iframe')"]]) { opening[id].push(await open(name, ready)); await close(name) }
  console.log('Opening (ms), three times each:', JSON.stringify(opening))

  // New versions come by themselves. A page that is open keeps its own.
  await open('对白.srt', cues)
  await at('window.mine=1')
  own.publish(place, { change: (manifest) => ({ ...manifest, version: '9.0.0', ...(manifest.id === 'webpage' && { permissions: [...manifest.permissions, 'project:write'] }) }) })
  await check()
  await until(async () => await version('cut') === '9.0.0', 'the editor arrives by itself')
  assert.ok(server.asked.includes('subtitles/9.0.0.tgz'), 'subtitles are fetched')
  await wait(500)
  assert.equal(await at('window.mine'), 1, 'the open page was not reloaded')
  assert.equal(await version('subtitles'), '0.1.0')
  await close('对白.srt')
  await until(async () => await version('subtitles') === '9.0.0', 'subtitles move on once closed')
  const before = server.asked.length
  await open('二.cut', editor)
  assert.equal(await run(`!!document.querySelector('${shown} .plugin-errors')`), false)
  // An origin of its own, no network and no way to the workbench.
  assert.deepEqual(await at(`(async()=>({ own: /^cfb:\\/\\/plugin-[a-f0-9]+$/.test(self.origin), desktop: typeof window.desktop, net: await fetch('https://example.com').then(()=>'yes',()=>'no') }))()`), { own: true, desktop: 'undefined', net: 'no' })
  await close('二.cut')
  assert.equal(server.asked.length, before, 'opening asks no server')
  // More permissions wait for an answer.
  assert.equal(await version('webpage'), '0.1.0')
  assert.ok(!server.asked.includes('webpage/9.0.0.tgz'), 'not even fetched before')
  await page()
  await until(() => run(`!!${card('网页')}`), 'plugin page')
  await run(card('网页') + ".querySelector('.plugin-open').click()")
  await until(() => run("!!document.querySelector('.plugin-consent')"), 'question')
  await shot('consent')
  await run("document.querySelector('.plugin-consent .primary').click()")
  await until(async () => await version('webpage') === '9.0.0', 'agreed version')
  await until(() => run("!document.querySelector('.plugin-consent')"), 'question is gone')

  // Uninstalled from its details. Its files go, what it saved stays.
  await run("document.querySelector('.plugin-remove').click()")
  await until(() => run("!!document.querySelector('dialog[open]')"), 'asked')
  await shot('uninstall')
  await run("[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent.trim()==='卸载').click()")
  await until(async () => await version('webpage') === undefined, 'uninstalled')
  await until(() => run(`${card('网页')}?.querySelector('button')?.textContent==='安装'`), 'can be installed again')
  assert.ok(!existsSync(join(profile, 'plugin-runtime/cloud/webpage')))
  assert.equal(readFileSync(join(profile, 'plugin-data/webpage/storage.json'), 'utf8'), '{"online":["project:页面.html"]}')
  console.log('PASS nothing at first, hint, permissions, install, back after an earlier version, rights only for ours, background update, isolation, more permissions, uninstall')
}
const fail = (error) => { console.error('FAIL at: ' + step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 120_000)
app.on('quit', () => { server?.close(); rmSync(tmp, { recursive: true, force: true }) })
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), async (error) => { if (process.env.BOHU_TEST_SHOT) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'plugin-cloud-failed.png'), (await win.webContents.capturePage()).toPNG()); fail(error) }))
})
void own.serve(cdn, { online: false }).then((made) => {
  server = made
  own.point(publicKey, server.origin)
  require(process.env.BOHU_PAYLOAD || '../out/main/index.js')
})
