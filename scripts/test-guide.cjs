// npm run build && node_modules/.bin/electron scripts/test-guide.cjs
// The first minutes of someone new: the welcome page, the sample project without an account, and the guide through the workbench.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, existsSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-guide-'))), profile = join(tmp, 'profile'), home = join(tmp, 'home')
mkdirSync(profile); mkdirSync(home)
// A folder of the same name that is somebody's own.
const lang = process.env.BOHU_TEST_LANG ?? 'zh-CN', SAMPLE = { en: 'Bohu sample', 'zh-TW': '唐伯虎範例' }[lang] ?? '唐伯虎示例'
mkdirSync(join(home, SAMPLE)); writeFileSync(join(home, SAMPLE, '我的.txt'), 'mine')
app.setPath('userData', profile); app.setPath('sessionData', profile); app.setPath('home', home); app.dock?.hide(); app.commandLine.appendSwitch('lang', lang)
if (process.env.BOHU_TEST_THEME) require('electron').nativeTheme.themeSource = process.env.BOHU_TEST_THEME
const [WIDTH, HEIGHT] = (process.env.BOHU_TEST_SIZE ?? '1400x900').split('x').map(Number)

async function test(win) {
  const run = code => win.webContents.executeJavaScript(code)
  const until = async (code, label) => { for (let n = 0; n < 240; n++) { if (await run('!!(' + code + ')').catch(() => false)) return; await wait(50) } throw Error('Timeout: ' + label + '\n' + await run('document.body.innerText.slice(0,600)')) }
  const shot = async name => { if (process.env.BOHU_TEST_SHOT) { await wait(650); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await win.webContents.capturePage(undefined, { stayHidden: true })).toPNG()) } }
  await until("document.querySelector('.welcome-sample')", 'welcome')
  await shot('guide-0-welcome')
  await run("document.querySelector('.welcome-sample').click()")
  await until("document.querySelector('.guide-card')", 'the guide')
  const sample = join(home, SAMPLE + ' 2')
  assert.deepEqual(readdirSync(join(home, SAMPLE)), ['我的.txt'], 'a folder of the user is left alone')
  if (lang === 'zh-CN') assert.deepEqual(readdirSync(sample).sort(), ['.canvas', '分镜.csv', '剧本.md', '成片', '美术', '镜头'].sort())
  assert.ok(!readdirSync(home).some(name => name.endsWith('.bohu-sample')))
  await until("document.querySelectorAll('.agent-message').length >= 4", 'the sample conversation')

  await wait(800)
  assert.ok(await run("(b=>b.scrollHeight-b.scrollTop-b.clientHeight)(document.querySelector('.agent-messages'))") < 90, 'the conversation is at its end')
  const step = () => run(`(()=>{const c=document.querySelector('.guide-card'),s=document.querySelector('.guide-spot')?.getBoundingClientRect(),r=c.getBoundingClientRect();
    return {title:c.querySelector('h2').innerText,count:c.querySelector('.guide-count').innerText,side:c.dataset.side,inside:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,
      clear:c.dataset.side==='inside'||!s||r.right<=s.left||r.left>=s.right||r.bottom<=s.top||r.top>=s.bottom, spot:s&&[s.left,s.top,s.width,s.height].map(Math.round)}})()`)
  const over = async selector => run(`(()=>{const s=document.querySelector('.guide-spot').getBoundingClientRect(),t=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return Math.abs(s.left-t.left)<12&&Math.abs(s.top-t.top)<12&&Math.abs(s.right-t.right)<12&&Math.abs(s.bottom-t.bottom)<12})()`)
  const targets = ['.project-line', '.canvas-surface', '.canvas-menu', '.agent-composer', '.agent-run', '.agent-approval', '.account-entry', '.open-project']
  for (const [i, target] of targets.entries()) {
    await until(`document.querySelector('.guide-count').innerText.startsWith('${i + 1} / ${targets.length}')`, 'step ' + (i + 1))
    await wait(500)
    const now = await step(); console.log(JSON.stringify(now))
    assert.ok(now.inside, 'the card is on screen: ' + now.title); assert.ok(now.clear, 'the card does not cover what it explains: ' + now.title)
    // In a narrow window the list is put away, and the guide points at the next best thing.
    if (WIDTH > 850) assert.ok(await over(target), 'points at ' + target)
    await shot('guide-' + (i + 1))
    if (i < targets.length - 1) await run("(b=>b.click())([...document.querySelectorAll('.guide-card footer button')].filter(b=>!b.classList.contains('guide-back')).at(0))")
  }
  assert.equal(await run("document.querySelectorAll('.canvas-menu').length"), 0, 'the menu is put away')
  // Keys go to the guide alone, back and forth, and out.
  const key = name => run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${name}',bubbles:true,cancelable:true}));0`)
  await run("window.leaked=[];addEventListener('keydown',e=>leaked.push(e.key),true);document.addEventListener('keydown',e=>leaked.push(e.key));0")
  await key('ArrowLeft'); await until("document.querySelector('.guide-count').innerText.startsWith('7')", 'back'); await key('ArrowRight'); await until("document.querySelector('.guide-count').innerText.startsWith('8')", 'on')
  await key('Delete'); assert.deepEqual(await run('leaked'), [], 'nothing behind the guide hears a key')
  await key('Escape'); await until("!document.querySelector('.guide')", 'closed')
  await run('location.reload()'); await until("document.querySelector('#agent-prompt')", 'again'); await wait(2500)
  assert.equal(await run("!!document.querySelector('.guide')"), false, 'shown once')

  // From the settings it comes back, and the sample opens the same folder.
  await run("window.dispatchEvent(new KeyboardEvent('keydown',{key:',',metaKey:true,bubbles:true,cancelable:true}))"); await until("document.querySelector('.pref-guide button')", 'settings'); await shot('guide-9-settings')
  assert.equal(await run(`window.desktop.sample('${lang}')`), sample)
  await run("[...document.querySelectorAll('.pref-guide button')].at(-1).click()"); await until("document.querySelector('.guide-card')", 'the guide again')
  const session = JSON.parse(readFileSync(join(sample, '.canvas/sessions', readdirSync(join(sample, '.canvas/sessions'))[0]), 'utf8'))
  assert.equal(session.status, 'completed'); assert.ok(existsSync(join(sample, session.changes.at(-1).path)))

  // With a folder of one's own there is no sample to talk about, and nothing is put into the folder.
  const own = join(home, 'own'); mkdirSync(own)
  await run(`window.desktop.setRoot(${JSON.stringify(own)}).then(()=>{localStorage.setItem('bohu.guide.pending','1');location.reload()});0`)
  await until("document.querySelector('.guide-count')?.innerText==='1 / 7'", 'the guide in an own folder'); await shot('guide-own')
  await key('Escape'); await until("!document.querySelector('.guide')", 'skipped')
  await wait(500); assert.deepEqual(readdirSync(own).filter(name => name !== '.canvas'), [])

  // The welcome page comes back when a project was moved away. Someone with projects in the list is not new.
  await run("localStorage.setItem('bohu.welcome.pending','1');location.reload();0")
  await until("document.querySelector('.welcome .setup-later:enabled')", 'the welcome page again'); await run("document.querySelector('.welcome .setup-later').click()")
  await until("document.querySelector('.project-line')", 'the projects again'); await wait(2500)
  assert.equal(await run("!!document.querySelector('.guide')"), false, 'no guide for someone who has projects')
  console.log('PASS welcome, sample project, guide step by step, keys, once only, again from the settings')
}
const fail = error => { console.error(error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 90000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setBounds({ x: 0, y: 0, width: WIDTH, height: HEIGHT }); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
