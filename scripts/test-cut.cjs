// npm run build && node_modules/.bin/electron scripts/test-cut.cjs
// The editor in a real window: an old project, importing, cutting by hand, saving, exporting, and what a conversation may do.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, renameSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-cut-')))
const profile = join(tmp, 'profile'), root = join(tmp, '项目 1')
for (const dir of [profile, join(root, '素材'), join(root, '旧片.cut'), join(root, '新片.cut'), join(root, '空.cut')]) mkdirSync(dir, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.commandLine.appendSwitch('lang', 'zh-CN')
app.dock?.hide()
process.env.PATH += ':/opt/homebrew/bin:/usr/local/bin'
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 26 })
for (const [name, color, tone] of [['镜头 1', 'red', 300], ['镜头 2', 'green', 600], ['镜头 3', 'blue', 900]])
  ffmpeg('-f', 'lavfi', '-i', `color=c=${color}:s=640x360:r=30:d=4`, '-f', 'lavfi', '-i', `sine=f=${tone}:d=4`, '-pix_fmt', 'yuv420p', '-g', '30', join(root, '素材', name + '.mp4'))
ffmpeg('-f', 'lavfi', '-i', 'color=c=orange:s=640x360', '-frames:v', '1', join(root, '素材', '海报.png'))
writeFileSync(join(root, '旧片.cut', 'timeline.json'), JSON.stringify({ version: 1, width: 1280, height: 720, fps: 25, clips: [
  { id: 'a', src: 'project:素材/镜头 2.mp4', type: 'video', in: 1, out: 3 }, { id: 'b', src: 'project:素材/海报.png', type: 'image', in: 0, out: 2 }, { id: 'c', src: 'project:素材/没有了.mp4', type: 'video', in: 0, out: 2 }] }))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
require('./own-plugins.cjs').install(tmp, profile, ['cut'])

let step = ''
// The view menu, and the list in it.
const listView = "(async()=>{document.querySelector('.view-choice').click();for(let i=0;i<80;i++){const b=document.querySelector('.canvas-menu [data-command=list]');if(b)return b.click();await new Promise(r=>setTimeout(r,25))}})()"
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note, tries = 400) => { step = note; for (let n = 0; n < tries; n++) { if (await Promise.race([work(), wait(3000)])) return; await wait(50) } throw Error('Timeout: ' + note) }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(600); writeFileSync(join(process.env.BOHU_TEST_SHOT, 'cut-' + name + '.png'), (await web.capturePage()).toPNG()) } }
  const frame = async () => { const src = await run("document.querySelector('.plugin-page:not([hidden]) iframe')?.src ?? ''"); return web.mainFrame.framesInSubtree.find((f) => src && f.url.split('?')[0] === src.split('?')[0]) }
  const at = async (code) => (await frame())?.executeJavaScript(code)
  const film = () => at('bohuCut.describe()')
  const clips = async () => (await film()).items.map((i) => [i.type, i.from, i.durationInFrames, i.source])
  const errors = () => run("document.querySelector('.plugin-page:not([hidden]) .plugin-errors pre')?.textContent ?? ''")
  const open = async (name) => {
    await run(`window.desktop.list(${JSON.stringify(root)}).then(l=>l.find(e=>e.name===${JSON.stringify(name)})).then(e=>e)`)
    const tab = `[...document.querySelectorAll('.wb-tab [role=tab]')].find(t=>t.getAttribute('aria-label')===${JSON.stringify(name)})`, item = `document.querySelector('.directory button.directory-entry[title="${name}"]')`
    if (await run('!!' + tab)) await run(tab + '.click()')
    else { if (!await run("!!document.querySelector('.directory')")) await run(listView); await until(() => run('!!' + item), 'listed ' + name); await run(item + ".dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))") }
    await until(() => run(`document.querySelector('.plugin-page:not([hidden])')?.getAttribute('aria-label').endsWith(${JSON.stringify(name)}) ?? false`), 'opened ' + name)
    await until(() => at('!!globalThis.bohuCut?.ready').catch(() => false), 'editor for ' + name)
  }
  // Input goes through the debugging protocol, the only way into a frame of another process.
  web.debugger.attach('1.3')
  const send = (method, params) => web.debugger.sendCommand(method, params), focused = { enabled: true }
  web.debugger.on('message', (_e, method, { sessionId }) => { if (method === 'Target.attachedToTarget') void web.debugger.sendCommand('Emulation.setFocusEmulationEnabled', focused, sessionId).catch(() => {}) })
  await send('Emulation.setFocusEmulationEnabled', focused)
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
  const click = async (selector) => {
    await until(() => at(`!!(${selector})`), 'shows ' + selector)
    await at(`(${selector}).scrollIntoView({ block: 'nearest' })`)
    const [x, y] = await at(`(b=>[b.left+b.width/2,b.top+b.height/2])((${selector}).getBoundingClientRect())`), [left, top] = await run("(b=>[b.left,b.top])(document.querySelector('.plugin-page:not([hidden]) iframe').getBoundingClientRect())")
    const p = { x: Math.round(x + left), y: Math.round(y + top) }
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p })
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...p, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 })
    await wait(80)
  }
  const press = async (key, modifiers = 0) => {
    const event = { key, code: key === ' ' ? 'Space' : 'Key' + key.toUpperCase(), windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), modifiers }
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
    await wait(80)
  }
  const command = process.platform === 'darwin' ? 4 : 2, alt = 1
  const named = (scope, text) => `[...document.querySelectorAll('${scope}')].find(b=>b.textContent.trim()===${JSON.stringify(text)})`
  const saved = (name) => { try { return JSON.parse(readFileSync(join(root, name, 'project.json'), 'utf8')) } catch { return null } }

  await until(() => run("!!document.querySelector('.view-choice') && !!document.querySelector('#stage')"), 'workbench')
  await until(async () => (await run('window.desktop.plugins.list()')).some((p) => p.id === 'cut' && p.state === 'on'), 'plugin')
  assert.deepEqual((await run('window.desktop.plugins.list()')).find((p) => p.id === 'cut').permissions, ['project:read'])

  // A project of the plugin before this one is taken over. Its own file stays as it is.
  const before = readFileSync(join(root, '旧片.cut', 'timeline.json'), 'utf8')
  await open('旧片.cut')
  const old = await film()
  assert.deepEqual([old.fps, old.width, old.height], [25, 1280, 720])
  assert.deepEqual(old.items.map((i) => [i.type, i.from, i.durationInFrames, i.sourceStart ?? 0, i.source]), [['video', 0, 50, 30, '素材/镜头 2.mp4'], ['audio', 0, 50, 30, '素材/镜头 2.mp4'], ['image', 50, 50, 0, '素材/海报.png']])
  await until(() => at("document.body.innerText.includes('没有了.mp4')"), 'names what is missing')
  assert.equal(readFileSync(join(root, '旧片.cut', 'timeline.json'), 'utf8'), before)
  assert.equal(saved('旧片.cut').timeline.items.length, 3)

  // The page has an origin of its own and still reaches nothing of the application or the network.
  assert.deepEqual(await at(`(async () => { const can = async (f) => { try { await f(); return true } catch { return false } }
    return { own: /^cfb:\\/\\/plugin-[a-f0-9]+$/.test(self.origin), parent: await can(() => parent.document.body), desktop: typeof window.desktop, net: await can(() => fetch('https://example.com')),
      local: await can(() => fetch('cfb://local/' + encodeURIComponent(${JSON.stringify(join(profile, 'config.json'))}))), secret: await can(() => bohu.files.read('../../profile/config.json')) } })()`),
  { own: true, parent: false, desktop: 'undefined', net: false, local: false, secret: false })

  // Importing with the button. Media stays where it is.
  await open('新片.cut')
  await click(named('button', '导入'))
  await until(() => at("document.querySelectorAll('.bohu-picker [role=option]').length===4"), 'picker lists the project')
  await at("[...document.querySelectorAll('.bohu-picker [role=option]')].forEach(b=>b.click())")
  await shot('picker')
  await click("document.querySelector('.bohu-picker button[value=ok]')")
  await until(() => existsSync(join(root, '新片.cut', 'media')) && readdirSync(join(root, '新片.cut', 'media')).length === 4, 'imported')
  const { source, storageType } = JSON.parse(readFileSync(join(root, '新片.cut', 'media', readdirSync(join(root, '新片.cut', 'media'))[0]), 'utf8'))
  assert.ok(source.startsWith('project:素材/') && storageType === 'handle')

  // What a conversation does, then the same film by hand.
  const made = await at("bohuCut.edit({ steps: [{ op: 'append', source: '素材/镜头 3.mp4', in: 1, out: 3 }, { op: 'append', source: '素材/镜头 1.mp4', in: 1, out: 3 }] })")
  assert.equal(made.applied, 2)
  const ids = made.results.map((r) => r.created[0].id)
  assert.equal((await at(`bohuCut.edit({ steps: [{ op: 'addTransition', leftClipId: '${ids[0]}', rightClipId: '${ids[1]}', presentation: 'fade', durationInFrames: 10 }] })`)).applied, 1)
  await at(`bohuCut.edit({ steps: [{ op: 'setTransform', id: '${ids[1]}', transform: { x: 40, width: 960, height: 540 } }] })`)
  assert.deepEqual(saved('新片.cut').timeline.items.find((i) => i.id === ids[1]).transform, { x: 40, width: 960, height: 540 }, 'a clip that was never moved')
  const wrong = await at("bohuCut.edit({ steps: [{ op: 'append', source: '素材/镜头 2.mp4', out: 1 }, { op: 'split', id: 'none', frame: 3 }, { op: 'append', source: '素材/镜头 2.mp4' }] })")
  assert.equal(wrong.applied, 1)
  assert.match(wrong.problem, /第 2 步 split 失败，之后的步骤没有执行/)
  assert.deepEqual((await at("bohuCut.describe({}, { cwd: '第一集/草稿' })")).items[0].source, '../../素材/镜头 3.mp4')
  assert.match(await at("bohuCut.edit({ steps: [{ op: 'append', source: '../x.mp4' }] }).catch(e=>e.message)"), /当前项目内/)
  assert.equal(saved('新片.cut').timeline.items.length, 6, 'saved without asking')
  await click("document.querySelector('h1')")
  await press('z', command)
  await until(async () => (await film()).items.length === 4, 'the last step can be undone')
  await until(() => saved('新片.cut').timeline.items.length === 4, 'saved a moment later')
  await press(' ')
  await wait(900)
  await press(' ')
  await press('c', alt)
  await until(async () => (await film()).items.length === 6, 'split at the playhead')
  await until(() => run("!document.querySelector('.tab-dirty')"), 'saved mark')
  // The conversation is open beside it: the picture still has its place, and nothing in the bar wraps.
  const narrow = await at("(()=>{const c=[...document.querySelectorAll('canvas')].filter(c=>c.width>1000&&c.clientHeight>50)[0]?.getBoundingClientRect();return{page:innerWidth,picture:Math.round(c?.width??0),bar:document.querySelector('[role=toolbar] h1').offsetHeight,clips:[...document.querySelectorAll('[data-item-id]')].filter(e=>{const b=e.getBoundingClientRect();return b.left<innerWidth-80&&b.right>300&&b.width>20}).length}})()")
  assert.ok(narrow.page < 900 && narrow.picture > 250 && narrow.bar < 30 && narrow.clips >= 2, JSON.stringify(narrow))
  await shot('timeline')
  assert.equal(await errors(), '')

  // Closing and opening again.
  const cut = await clips()
  await run("document.querySelector('.plugin-page:not([hidden]) header .plugin-icon').click()")
  await wait(300)
  await until(() => at('!!globalThis.bohuCut?.ready').catch(() => false), 'opened again')
  assert.deepEqual(await clips(), cut)
  const raw = readFileSync(join(root, '新片.cut', 'project.json'), 'utf8')
  assert.doesNotMatch(raw, /cfb:|blob:|plugin-/)

  // Another program changes the project.
  const other = JSON.parse(raw)
  other.metadata.backgroundColor = '#102030'
  other.timeline.items = other.timeline.items.map((i) => ({ ...i, label: '外面改过' }))
  writeFileSync(join(root, '新片.cut', 'project.json'), JSON.stringify(other))
  await until(() => at("!!globalThis.bohuCut?.ready && bohuCut.describe().items.every(i=>i.label==='外面改过')").catch(() => false), 'takes over an outside change')

  // Exporting with the button, while another tab is in front.
  await click(named('[role=toolbar] button', '导出'))
  await click("document.querySelector('[role=menuitem]')")
  await wait(900)
  await click(named('[role=dialog] button', '导出视频'))
  await until(() => at("[...document.querySelectorAll('[role=dialog] button')].some(b=>/下载/.test(b.textContent))"), 'rendered', 1200)
  await shot('exported')
  await click("[...document.querySelectorAll('[role=dialog] button')].find(b=>/下载/.test(b.textContent))")
  await until(() => existsSync(join(root, '新片.cut', '成片', '新片.mp4')), 'result in the project')
  await open('空.cut')
  const film1 = join(root, '新片.cut', '成片', '新片.mp4')
  const color = (second, x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(second), '-i', film1, '-frames:v', '1', '-vf', `crop=16:16:${x}:${y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])].map((v) => v > 90)
  assert.deepEqual([color(0.6, 1000, 540), color(0.6, 100, 100)], [[false, false, true], [false, false, true]], 'blue all over')
  assert.deepEqual([color(3.4, 1000, 540), color(3.4, 100, 100)], [[true, false, false], [false, false, false]], 'then a smaller red one')
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', film1]).toString())
  assert.ok(Math.abs(seconds - 4) < 0.2, seconds + ' s')
  await open('新片.cut')
  await click(named('[role=dialog] button', '关闭'))
  const again = at("bohuCut.export({ quality: 'low' })")
  await open('空.cut')
  assert.equal((await again).file, '成片/新片 (2).mp4', 'goes on behind another tab and replaces nothing')

  // A result larger than one piece arrives whole.
  await at("bohu.save('成片/大.bin', new Blob([new Uint8Array(20 * 1024 * 1024 + 7).map((_, i) => i % 251)]))")
  const big = readFileSync(join(root, '空.cut', '成片', '大.bin'))
  assert.ok(big.length === 20 * 1024 * 1024 + 7 && big.every((v, i) => v === i % 251))
  assert.deepEqual(readdirSync(join(root, '空.cut', '成片')), ['大.bin'])

  // A clip that moved is named, and comes back with its file.
  renameSync(join(root, '素材', '镜头 1.mp4'), join(root, '素材', '改名.mp4'))
  await open('新片.cut')
  await at('location.reload()').catch(() => {})
  await wait(300)
  await until(() => at("/缺失 1/.test(document.body.textContent)").catch(() => false), 'missing clip')
  renameSync(join(root, '素材', '改名.mp4'), join(root, '素材', '镜头 1.mp4'))
  await at('location.reload()').catch(() => {})
  await wait(300)
  await until(() => at("/缺失 0/.test(document.body.textContent) && !!globalThis.bohuCut?.ready").catch(() => false), 'clip is back')
  console.log('PASS old project, import, undo, split, autosave, reload, outside change, export in the background, large files, missing clip, isolation')
}
const fail = async (error) => { console.error('FAIL at: ' + step, error); const w = require('electron').BrowserWindow.getAllWindows()[0]; if (process.env.BOHU_TEST_SHOT && w) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'cut-failed.png'), (await w.webContents.capturePage()).toPNG()); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 150_000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.setBounds({ x: 0, y: 0, width: 1440, height: 900 })
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require(process.env.BOHU_PAYLOAD || '../out/main/index.js')
