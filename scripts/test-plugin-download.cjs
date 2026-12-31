// npm run build && node_modules/.bin/electron scripts/test-plugin-download.cjs
// Installing over a slow line: how far and how fast, the page closed and opened again meanwhile, a connection that breaks
// and comes back, one that stays away and is tried again, and two plugins one after the other. One of ours and one from a
// list of its own look the same. BOHU_TEST_SHOT=<folder> keeps pictures, BOHU_TEST_THEME=dark takes them in the dark.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { createHash, generateKeyPairSync, randomBytes, sign } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const own = require('./own-plugins.cjs')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-plugin-download-'))), profile = join(tmp, 'profile'), root = join(tmp, '项目')
for (const dir of [profile, root]) mkdirSync(dir)
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.commandLine.appendSwitch('lang', 'zh-CN')
app.dock?.hide()
if (process.env.BOHU_TEST_THEME) require('electron').nativeTheme.themeSource = process.env.BOHU_TEST_THEME
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
const { publicKey, cdn } = own.publish(join(tmp, 'own')), MB = 1024 * 1024

// One with a list of its own, as large as a program would make it.
const grid = join(tmp, 'grid'), pair = generateKeyPairSync('ed25519')
mkdirSync(grid); mkdirSync(join(cdn, 'grid'))
writeFileSync(join(grid, 'plugin.json'), JSON.stringify({ id: 'grid', name: '多维表格', version: '1.0.0', api: 1, app: { entry: 'index.html' } }))
writeFileSync(join(grid, 'index.html'), '<p>1</p>')
writeFileSync(join(grid, 'data.bin'), randomBytes(6 * MB))
const content = execFileSync('node', ['--experimental-transform-types', '--import', './tests/register.mjs', '--input-type=module', '-e', `
  const { pack } = await import('./scripts/release/pluginPackage.mjs'), { contents } = await import('./src/main/plugins/store.ts'), { writeFileSync } = await import('node:fs')
  const [dir, to] = process.argv.slice(1)
  writeFileSync(to, pack(dir, 'grid'))
  process.stdout.write((await contents(dir)).digest)`, grid, join(tmp, 'grid.tgz')], { cwd: join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const data = readFileSync(join(tmp, 'grid.tgz')), platform = process.platform + '-' + process.arch
writeFileSync(join(cdn, `grid/1.0.0-${platform}.tgz`), data)
const list = { kind: 'bohu-plugin', id: 'grid', serial: 1, releases: [{ version: '1.0.0', app: '0.1.0', permissions: [], opens: [], platforms: { [platform]: { size: data.length, sha256: createHash('sha256').update(data).digest('hex'), content } } }] }
writeFileSync(join(cdn, 'grid/index.json'), JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), pair.privateKey).toString('base64') }))

let step = '', server
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note, tries = 1000) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([work(), wait(3000)])) return; await wait(20) } throw Error('Timeout: ' + note) }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { web.invalidate(); await web.capturePage(); await wait(300); writeFileSync(join(process.env.BOHU_TEST_SHOT, `plugin-download-${process.env.BOHU_TEST_THEME ?? 'light'}-${name}.png`), (await web.capturePage()).toPNG()) } }
  const page = () => run("[...document.querySelectorAll('.wb-side button, .wb button')].find(b=>/^(插件|Plugins)$/.test(b.textContent.trim())).click()")
  const card = (name) => `[...document.querySelectorAll('.plugin-card')].find(c=>c.querySelector('.plugin-card-head').textContent.includes('${name}'))`
  const bar = (name) => run(`(e=>e&&{ value: e.querySelector('progress').value, text: e.innerText.replace(/\\n/g,' ') })(${card(name)}?.querySelector('.update-progress'))`)
  const ask = async (name) => { await until(() => run(`!!${card(name)}?.querySelector('.plugin-card-head button')`), name + ' can be installed'); await run(card(name) + ".querySelector('.plugin-card-head button').click()"); await until(() => run(`!!${card(name)}.querySelector('.offer-consent .primary')`), name + ' asks') }
  const agree = (name) => run(card(name) + ".querySelector('.offer-consent .primary').click()")
  const here = (name) => run(`!!${card(name)}?.querySelector('[role=switch]')`)
  const shows = (name, pattern) => until(async () => pattern.test((await bar(name))?.text ?? ''), name + ' shows ' + pattern)
  const running = /^\d+%\s*\d+\.\d \/ \d+\.\d MB\s+\d+(\.\d)? [KM]B\/s · 约 \d+ 秒$/

  await until(() => run("!!document.querySelector('.view-choice') && !!document.querySelector('#stage')"), 'workbench')
  await page()
  // How far and how fast.
  await ask('剪辑台')
  assert.match(await run(card('剪辑台') + ".querySelector('.offer-consent .primary').textContent"), /^安装 · \d+\.\d MB$/)
  await agree('剪辑台')
  await shows('剪辑台', running)
  const first = await bar('剪辑台')
  console.log('while it downloads:', first.text)
  assert.equal(await run(`!!${card('剪辑台')}.querySelector('button')`), false, 'nothing to press twice')
  await wait(700)
  await shot('running')
  // The page is only a view of it.
  await run("document.querySelector('.plugin-center header button').click()")
  await until(() => run("!document.querySelector('.plugin-center')"), 'closed')
  await wait(800)
  await page()
  await until(async () => (await bar('剪辑台'))?.value > first.value, 'goes on where it is')
  // The connection breaks and comes back.
  server.state.online = false
  await shows('剪辑台', /连接中断，正在重新连接/)
  assert.doesNotMatch((await bar('剪辑台')).text, /B\/s/)
  await shot('retrying')
  const held = (await bar('剪辑台')).value
  server.state.online = true
  await until(async () => { const now = await bar('剪辑台'); return now && now.value > held && running.test(now.text) }, 'goes on')
  server.state.speed = 0
  await until(() => here('剪辑台'), 'installed')
  assert.equal(server.asked.filter((n) => n === 'cut/1.0.0.tgz').length >= 2, true)

  // It stays away: said once and in words, and the same button tries again.
  server.state.speed = MB
  await ask('多维表格')
  await agree('多维表格')
  await shows('多维表格', running)
  server.state.online = false
  await until(() => run(`${card('多维表格')}?.querySelector('[role=alert]')?.textContent.includes('网络中断，请重试') ?? false`), 'gives up', 1500)
  await shot('failed')
  assert.match(await run(card('多维表格') + ".querySelector('.offer-consent .primary').textContent"), /^重试 · /)
  // Opened again it still says what happened.
  await run("document.querySelector('.plugin-center header button').click()")
  await until(() => run("!document.querySelector('.plugin-center')"), 'closed')
  await page()
  await until(() => run(`${card('多维表格')}?.querySelector('.plugin-alert')?.textContent.includes('网络中断') ?? false`), 'still says so')
  server.state.online = true
  await ask('多维表格')
  await agree('多维表格')
  await shows('多维表格', running)
  // Another one while the first is on its way.
  server.state.speed = 3 * MB
  await ask('CSV 表格')
  await agree('CSV 表格')
  await until(() => here('CSV 表格'), 'the second')
  assert.ok(await bar('多维表格'), 'the first goes on')
  await until(() => here('多维表格'), 'the first')
  // One right after the other.
  await ask('字幕'); await agree('字幕')
  await ask('网页'); await agree('网页')
  await until(async () => await here('字幕') && await here('网页'), 'one after the other')
  assert.equal(await run("document.querySelectorAll('.plugin-center [role=alert], .plugin-center .plugin-alert, .update-progress').length"), 0)
  await shot('done')
  for (const dir of ['cloud/cut', 'offers']) assert.deepEqual(readdirSync(join(profile, 'plugin-runtime', dir)).filter((n) => n.startsWith('.')), [], 'nothing is left of the downloads')
  console.log('PASS amount and speed, page closed and opened again, reconnecting, failing and trying again, two plugins')
}
const fail = async (error) => {
  console.error('FAIL at: ' + step, error)
  const { BrowserWindow } = require('electron')
  if (process.env.BOHU_TEST_SHOT) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'plugin-download-failed.png'), (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG())
  app.exit(1)
}
setTimeout(() => fail(Error('Test timed out')), 120_000)
app.on('quit', () => { server?.close(); rmSync(tmp, { recursive: true, force: true }) })
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
void own.serve(cdn, { speed: MB }).then((made) => {
  server = made
  own.point(publicKey, server.origin)
  process.env.BOHU_PLUGIN_OFFERS = JSON.stringify([{ id: 'grid', name: '多维表格', about: '像数据库一样管理内容的表格：多种字段、视图、筛选、公式和关联。', color: '#2f7cf6', origin: server.origin + 'grid/', publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }) }])
  require(process.env.BOHU_PAYLOAD || '../out/main/index.js')
})
