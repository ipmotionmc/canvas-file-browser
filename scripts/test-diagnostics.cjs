// npm run build && node_modules/.bin/electron scripts/test-diagnostics.cjs
// What an installed application writes down about itself, and packing it for someone else to read. Needs unzip.
const { app, shell } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readdirSync, rmSync, existsSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-diagnostics-'))), profile = join(tmp, 'profile'), root = join(tmp, 'project'), downloads = join(tmp, 'downloads'), logs = join(profile, 'logs')
for (const dir of [profile, root, downloads, logs]) mkdirSync(dir)
app.setPath('userData', profile); app.setPath('sessionData', profile); app.setPath('downloads', downloads); app.dock?.hide(); app.commandLine.appendSwitch('lang', 'zh-CN')
writeFileSync(join(logs, '2020-01-01.log'), 'long ago')
const session = { id: randomUUID(), title: '秘密计划', provider: 'codex', projectRoot: root, cwd: root, createdAt: 1, updatedAt: 1, status: 'idle', activity: '', requests: [], changes: [],
  messages: [{ id: '1', role: 'user', text: '这句话不能外传', at: 1 }] }
writeFileSync(join(profile, 'agent-sessions.json'), JSON.stringify({ version: 1, sessions: [session] }))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
let shown
shell.showItemInFolder = path => { shown = path }

async function test(win) {
  const run = code => win.webContents.executeJavaScript(code)
  const until = async (code, label) => { for (let n = 0; n < 200; n++) { if (await run('!!(' + code + ')').catch(() => false)) return; await wait(50) } throw Error('Timeout: ' + label) }
  const block = ms => `(()=>{const end=performance.now()+${ms};while(performance.now()<end);})()`
  await until("document.querySelector('.open-settings')", 'client')
  console.warn('[runtime] a test warning, token=q9w8e7r6t5')
  await run("console.error('a test error in the window')")
  // The window is stuck for a moment, then the main process.
  await run(`setTimeout(()=>${block(900)},0);0`)
  const end = Date.now() + 1200; while (Date.now() < end);
  await wait(10500)
  await run("document.querySelector('.open-settings').click()")
  await until("document.querySelector('.pref-shell')", 'settings')
  await run("[...document.querySelectorAll('.pref-shell nav button')].find(b=>b.innerText.trim()==='问题反馈').click()")
  await until("/保留最近 14 天/.test(document.querySelector('.pref-feedback')?.innerText)", 'feedback')
  await run("(f=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(f,'打字很卡，晚上七点');f.dispatchEvent(new InputEvent('input',{bubbles:true}))})(document.querySelector('.pref-feedback textarea'))")
  await run("document.querySelector('.feedback-save').click()")
  await until("/已存到/.test(document.querySelector('.pref-feedback').innerText)", 'saved')
  if (process.env.BOHU_TEST_SHOT) { await wait(400); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'feedback.png'), (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG()) }
  const [name] = readdirSync(downloads), path = join(downloads, name)
  assert.equal(shown, path); assert.match(name, /^bohu-diagnostics-[\d.]+-\d{8}-\d{6}\.zip$/)
  const read = file => execFileSync('unzip', ['-p', path, file]).toString(), names = execFileSync('unzip', ['-Z1', path]).toString().trim().split('\n')
  assert.equal(read('problem.txt'), '打字很卡，晚上七点')
  const computer = JSON.parse(read('computer.json')); assert.ok(computer.version && computer.cpu && computer.memoryMB && computer.processes.length)
  const text = names.filter(n => n.startsWith('logs/')).map(read).join('')
  if (process.env.BOHU_TEST_SHOT) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'log.txt'), text)
  assert.match(text, /INFO  \[app\] start /); assert.match(text, /WARN  \[runtime\] a test warning, token=\*\*\*/); assert.match(text, /ERROR \[window\] a test error in the window/)
  const slow = JSON.parse(/WARN  \[slow\] window (\{.*)/.exec(text)[1]); assert.ok(slow.longest >= 850 && slow.elements > 0 && slow.sessions === 1, JSON.stringify(slow))
  assert.ok(JSON.parse(/WARN  \[slow\] main process (\{.*)/.exec(text)[1]).longest >= 1000)
  assert.doesNotMatch(text, /q9w8e7|秘密计划|不能外传/)
  assert.ok(!existsSync(join(logs, '2020-01-01.log')), 'old logs are deleted')
  console.log('PASS warnings, errors, a slow window and main process, clean up, one file to send')
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 60000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setBounds({ x: 0, y: 0, width: 1200, height: 800 }); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
