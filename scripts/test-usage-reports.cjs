// npm run build && node_modules/.bin/electron scripts/test-usage-reports.cjs
// The client says that it counts before anything is sent, sends what it may, and stops when it is turned off.
// BOHU_USAGE_URL names a running website backend to report to instead of the one made here.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-usage-'))), profile = join(tmp, 'profile'), root = join(tmp, '秘密计划')
for (const dir of [profile, root]) mkdirSync(dir)
app.setPath('userData', profile); app.setPath('sessionData', profile); app.dock?.hide(); app.commandLine.appendSwitch('lang', 'zh-CN')
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
const outside = process.env.BOHU_USAGE_URL, got = []

async function test(win) {
  const run = code => win.webContents.executeJavaScript(code)
  const until = async (ready, label) => { for (let n = 0; n < 200; n++) { if (await (typeof ready === 'string' ? run('!!(' + ready + ')').catch(() => false) : ready())) return; await wait(50) } throw Error('Timeout: ' + label) }
  const shot = async name => { if (process.env.BOHU_TEST_SHOT) { await wait(500); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  const press = (inside, text) => run(`[...document.querySelectorAll('${inside} button')].find(b=>b.innerText.trim()==='${text}').click()`)
  const saved = () => JSON.parse(readFileSync(join(profile, 'usage-reports.json'), 'utf8'))
  await until("document.querySelector('.usage-notice')", 'the notice')
  await wait(1500)
  assert.equal(got.length, 0, 'nothing is sent before the notice was seen')
  await shot('usage-notice')
  await press('.usage-notice', '知道了')
  await until("!document.querySelector('.usage-notice')", 'the notice gone')
  if (!outside) {
    await until(() => got.length, 'the first report')
    assert.deepEqual(Object.keys(got[0]).sort(), ['install', 'os', 'reports', 'version'])
    assert.deepEqual(got[0].reports.map(report => report.name), ['app_open'])
    assert.doesNotMatch(JSON.stringify(got), /秘密/)
  } else await until(() => saved().install && !saved().waiting.length, 'reports taken')
  await run("document.querySelector('.open-settings').click()")
  await until("document.querySelector('.pref-shell')", 'settings')
  await press('.pref-shell nav', '问题反馈')
  await until("document.querySelector('.pref-usage input')?.checked", 'the switch')
  await run("document.querySelector('.pref-usage').scrollIntoView({block:'end'})")
  await shot('usage-switch')
  if (outside) return console.log('PASS reports reached ' + outside)
  await run("document.querySelector('.pref-usage input').click()")
  await until("document.querySelector('.pref-usage input').checked === false", 'turned off')
  await until(() => !saved().on, 'kept off')
  assert.equal(saved().install, undefined); assert.deepEqual(saved().waiting, [])
  console.log('PASS told first, reports without names, turned off and forgotten')
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 60000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setBounds({ x: 0, y: 0, width: 1200, height: 800 }); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
const server = createServer((req, res) => {
  let body = ''
  req.on('data', part => { body += part }).on('end', () => { got.push(JSON.parse(body)); res.end('{}') })
})
server.listen(0, '127.0.0.1', () => {
  process.env.BOHU_USAGE_URL ||= `http://127.0.0.1:${server.address().port}/device/reports`
  require('../out/main/index.js')
})
