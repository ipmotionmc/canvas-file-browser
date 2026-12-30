// npm run build && node_modules/.bin/electron scripts/test-plugin-cloud.cjs
// Newer versions of our plugins from a server of its own: they arrive in the background, an open page is left alone, and the
// editor gets the same isolation as the copy in the application. Prints how long it takes to open it, from either place.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-plugin-cloud-'))), profile = join(tmp, 'profile'), root = join(tmp, '项目'), cdn = join(tmp, 'cdn')
for (const dir of [profile, root, cdn, join(root, '一.cut'), join(root, '二.cut')]) mkdirSync(dir, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
writeFileSync(join(root, '对白.srt'), '1\n00:00:01,000 --> 00:00:03,000\n你好\n')
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))

// The same plugins with a higher version, packed and signed the way they are published.
for (const id of ['cut', 'subtitles', 'webpage']) {
  cpSync(join(__dirname, '../out/plugins', id), join(tmp, 'next', id), { recursive: true })
  const file = join(tmp, 'next', id, 'plugin.json')
  const manifest = { ...JSON.parse(readFileSync(file, 'utf8')), version: '9.0.0' }
  // This one asks for more than the copy in the application has.
  if (id === 'webpage') manifest.permissions.push('project:write')
  writeFileSync(file, JSON.stringify(manifest))
}
const publicKey = execFileSync('node', ['--experimental-transform-types', '--import', './tests/register.mjs', '--input-type=module', '-e', `
  import { createHash, generateKeyPairSync, sign } from 'node:crypto'
  import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
  const { pack, withRelease } = await import('./scripts/release/pluginPackage.mjs'), { contents } = await import('./src/main/plugins/store.ts')
  const [tmp] = process.argv.slice(-1), keys = generateKeyPairSync('ed25519')
  let list
  for (const id of ['cut', 'subtitles', 'webpage']) {
    const dir = tmp + '/next/' + id, data = pack(dir, id), { permissions = [] } = JSON.parse(readFileSync(dir + '/plugin.json', 'utf8'))
    mkdirSync(tmp + '/cdn/' + id)
    writeFileSync(tmp + '/cdn/' + id + '/9.0.0.tgz', data)
    list = withRelease(list, id, { version: '9.0.0', app: '0.1.0', size: data.length, sha256: createHash('sha256').update(data).digest('hex'), content: (await contents(dir)).digest, permissions })
  }
  writeFileSync(tmp + '/cdn/index.json', JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), keys.privateKey).toString('base64') }))
  process.stdout.write(keys.publicKey.export({ type: 'spki', format: 'pem' }))`, tmp], { cwd: join(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
let online = false
const asked = []
const server = createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1), file = join(cdn, name)
  asked.push(name)
  if (online && existsSync(file)) res.end(readFileSync(file)); else { res.writeHead(404); res.end() }
})

let step = ''
// The view menu, and the list in it.
const listView = "(async()=>{document.querySelector('.view-choice').click();for(let i=0;i<80;i++){const b=document.querySelector('.canvas-menu [data-command=list]');if(b)return b.click();await new Promise(r=>setTimeout(r,25))}})()"
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note, tries = 400) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([work(), wait(3000)])) return; await wait(20) } throw Error('Timeout: ' + note) }
  const shown = '.plugin-page:not([hidden])'
  const frame = async () => { const src = await run(`document.querySelector('${shown} iframe')?.src ?? ''`); return web.mainFrame.framesInSubtree.find((f) => src && f.url.split('?')[0] === src.split('?')[0]) }
  const at = async (code) => (await frame())?.executeJavaScript(code).catch(() => undefined)
  const open = async (name, ready) => {
    if (!await run("!!document.querySelector('.directory')")) await run(listView)
    const item = `document.querySelector('.directory button.directory-entry[title="${name}"]')`
    await until(() => run('!!' + item), 'listed ' + name)
    const begin = performance.now()
    await run(item + ".dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
    await until(() => run(`document.querySelector('${shown}')?.getAttribute('aria-label').endsWith('${name}') ?? false`), 'opened ' + name)
    await until(() => at(ready), 'ready ' + name)
    return Math.round(performance.now() - begin)
  }
  const close = async (name) => { await run(`[...document.querySelectorAll('.wb-tab')].find(t=>t.querySelector('[aria-label="${name}"]')).querySelector('button:not([role=tab])').click()`); await until(() => run(`!document.querySelector('.plugin-page[aria-label$="${name}"]')`), 'closed ' + name) }
  const version = async (id) => (await run('window.desktop.plugins.list()')).find((p) => p.id === id).manifest.version
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { web.invalidate(); await web.capturePage(); await wait(600); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'plugin-cloud-' + name + '.png'), (await web.capturePage()).toPNG()) } }
  const editor = '!!globalThis.bohuCut?.ready', cues = "document.querySelectorAll('.cue').length===1"

  await until(() => run("!!document.querySelector('.view-choice') && !!document.querySelector('#stage')"), 'workbench')
  const first = await version('cut')
  assert.notEqual(first, '9.0.0')
  const bundled = [await open('一.cut', editor)]
  await close('一.cut')
  bundled.push(await open('一.cut', editor))
  await close('一.cut')
  await open('对白.srt', cues)
  await at('window.mine=1')
  online = true
  // The first look at the server comes half a minute after the start.
  await until(async () => await version('cut') === '9.0.0', 'the editor arrives by itself', 3000)
  await until(async () => asked.includes('subtitles/9.0.0.tgz'), 'subtitles are fetched')
  await wait(1000)
  assert.equal(await at('window.mine'), 1, 'the open page was not reloaded')
  assert.notEqual(await version('subtitles'), '9.0.0')
  await close('对白.srt')
  await until(async () => await version('subtitles') === '9.0.0', 'subtitles move on once closed')
  const before = asked.length
  const cloud = [await open('二.cut', editor)]
  assert.equal(await run(`!!document.querySelector('${shown} .plugin-errors')`), false)
  // An origin of its own, no network and no way to the workbench, as before.
  assert.deepEqual(await at(`(async()=>({ own: /^cfb:\\/\\/plugin-[a-f0-9]+$/.test(self.origin), desktop: typeof window.desktop, net: await fetch('https://example.com').then(()=>'yes',()=>'no') }))()`), { own: true, desktop: 'undefined', net: 'no' })
  await close('二.cut')
  cloud.push(await open('二.cut', editor))
  await close('二.cut')
  await open('对白.srt', cues)
  assert.equal(asked.length, before, 'opening asks no server')
  // More permissions wait for an answer.
  assert.notEqual(await version('webpage'), '9.0.0')
  assert.ok(!asked.includes('webpage/9.0.0.tgz'), 'not even fetched before')
  await run("[...document.querySelectorAll('.wb-side button, .wb button')].find(b=>/^(插件|Plugins)$/.test(b.textContent.trim())).click()")
  await until(() => run("!!document.querySelector('.plugin-card')"), 'plugin page')
  await run("[...document.querySelectorAll('.plugin-open')].find(b=>/^(网页|Web page)$/.test(b.textContent)).click()")
  await until(() => run("!!document.querySelector('.plugin-consent')"), 'question')
  await shot('consent')
  await run("document.querySelector('.plugin-consent .primary').click()")
  await until(async () => await version('webpage') === '9.0.0', 'agreed version')
  await until(() => run("!document.querySelector('.plugin-consent')"), 'question is gone')
  console.log('Opening the editor (ms), application copy:', bundled.join(', '), ' cloud copy:', cloud.join(', '))
  console.log('PASS background update, open page kept, same isolation, no server while working, new permissions')
}
const fail = (error) => { console.error('FAIL at: ' + step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 120_000)
app.on('quit', () => { server.close(); rmSync(tmp, { recursive: true, force: true }) })
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
server.listen(0, '127.0.0.1', () => {
  process.env.BOHU_PLUGIN_CLOUD = JSON.stringify({ app: '0.1.10', publicKey, origin: 'http://127.0.0.1:' + server.address().port + '/' })
  require('../out/main/index.js')
})
