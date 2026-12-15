// npm run build && node_modules/.bin/electron scripts/test-skins.cjs
// Isolate Electron preferences, downloads and project data from the user's profile.
const { app, nativeTheme } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'canvas-skins-')))
const profile = join(dir, 'profile'),
  root = join(dir, 'project')
fs.mkdirSync(profile)
fs.mkdirSync(root)
app.setPath('userData', profile)
app.dock?.hide()
fs.writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
fs.writeFileSync(join(root, 'scene.csv'), 'Scene,Duration\nOpening,6\n')
async function test(win) {
  const web = win.webContents
  const run = (code) => web.executeJavaScript(code)
  const ready = async (code) => {
    for (let i = 0; i < 80; i++) {
      if (await run('Boolean(' + code + ')')) return
      await wait(50)
    }
    throw Error('Timed out: ' + code)
  }
  const click = async (selector) => {
    const el = 'document.querySelector(' + JSON.stringify(selector) + ')'
    await ready(el)
    await run(el + '.click()')
    await wait(60)
  }
  const screenshot = async (name) => {
    if (!process.env.SKIN_CAPTURE_DIR) return
    await wait(180)
    const img = await web.capturePage()
    fs.writeFileSync(join(process.env.SKIN_CAPTURE_DIR, name + '.png'), img.resize({ width: 1120 }).toPNG())
  }
  const check = async (id, bg) => {
    await ready('document.documentElement.dataset.skin === "' + id + '"')
    await ready(`(() => {
      const ctx = document.querySelector('#stage')?.getContext('2d')
      if (!ctx) return false
      const data = ctx.getImageData(0, 0, 20, 20).data
      let n = 0
      for (let i=0; i<data.length; i+=4) {
        if (((data[i]<<16) | (data[i+1]<<8) | data[i+2]) === 0x${bg}) n++
      }
      return n > 320
    })()`)
  }
  nativeTheme.themeSource = 'light'
  await click('.open-settings')
  await check('jade', 'f3f7f6')
  const press = async keyCode => {
    for (const type of ['keyDown','keyUp']) web.sendInputEvent({ type,keyCode })
    await wait(60)
  }
  const pointer = async (selector) => {
    const point = await run(`(() => {
      const el=document.querySelector('${selector}')
      const r=el.getBoundingClientRect()
      return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}
    })()`)
    for (const type of ['mouseDown','mouseUp']) web.sendInputEvent({type,button:'left',clickCount:1,...point})
    await wait(70)
  }
  const checkMenu = async () => {
    await ready("document.querySelector('.ui-select-list:popover-open')")
    assert.equal(await run(`(() => {
      const menu=document.querySelector('.ui-select-list')
      const rect=menu.getBoundingClientRect()
      const top=menu.querySelector('[role=option]').getBoundingClientRect()
      return rect.top>=0 && rect.left>=0 && rect.right<=innerWidth && rect.bottom<=innerHeight &&
        menu.contains(document.elementFromPoint(top.left+10,top.top+10)) &&
        menu.querySelectorAll('[aria-selected=true]').length===1
    })()`), true)
  }
  assert.equal(await run("document.querySelectorAll('select').length"),0)
  await click('.pref-row .ui-select')
  await checkMenu()
  await screenshot('select-light')
  await press('Down')
  await ready("document.querySelector('.ui-select-list [data-active=true]').dataset.value==='zh-CN'")
  await press('Escape')
  await ready("document.querySelector('dialog.preferences[open]') && !document.querySelector('.ui-select-list')")
  await pointer('.pref-row .ui-select')
  await pointer('.ui-select-list [data-value="zh-CN"]')
  await ready("!document.querySelector('.ui-select-list')")
  await ready("document.documentElement.lang === 'zh-CN'")
  await click('[data-skin-id="paper"]')
  await check('paper', 'f6f3ed')
  await screenshot('paper')
  await click('.pref-shell nav button:nth-child(3)')
  await screenshot('folder-paper')
  await click('.folder-options label')
  await run(`(() => {
    const input = document.querySelector('.folder-rules form input')
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    set.call(input, '临时素材')
    input.dispatchEvent(new Event('input', {bubbles:true}))
  })()`)
  await click('.folder-rules form button')
  await ready("document.querySelector('.folder-custom bdi')?.textContent === '临时素材'")
  await screenshot('folder-custom')
  await click('.folder-heading button')
  assert.equal(await run("document.querySelectorAll('.folder-options input:checked').length"), 10)
  assert.equal(await run("document.querySelectorAll('.folder-custom li').length"), 1)
  await click('.folder-custom button')
  await click('.pref-shell nav button:first-child')
  await click('[data-skin-id="midnight"]')
  await check('midnight', '10141d')
  assert.equal(
    await run("getComputedStyle(document.querySelector('.wb-sidebar')).backgroundColor"),
    'rgb(18, 26, 40)'
  )
  await screenshot('midnight')
  await click('.pref-row .ui-select')
  await checkMenu()
  await screenshot('select-dark')
  await press('End')
  await press('Enter')
  await ready("!document.querySelector('.ui-select-list')")
  await pointer('.pref-row .ui-select')
  await pointer('.ui-select-list [data-value="zh-CN"]')
  await ready("!document.querySelector('.ui-select-list')")
  await click('.pref-shell nav button:nth-child(3)')
  await screenshot('folder-night')
  await click('.pref-shell nav button:first-child')
  await click('.skin-follow input')
  await check('paper', 'f6f3ed')
  nativeTheme.themeSource = 'dark'
  await check('midnight', '10141d')
  await click('[data-field=canvasColor] .skin-swatches button')
  await check('midnight', 'ffffff')
  await click('[data-field=accentColor] .skin-swatches button:nth-child(4)')
  await click('[data-skin-id="graphite"]')
  await check('graphite', 'ffffff')
  await screenshot('custom')
  await click('.preferences header button')
  await screenshot('workspace')
  await click('.layout-mode')
  await checkMenu()
  await ready("document.querySelector('.ui-select-list')?.dataset.side==='above'")
  await screenshot('select-dock')
  await press('Escape')
  await ready("!document.querySelector('.ui-select-list')")
  await win.loadFile(join(__dirname, '../out/renderer/index.html'))
  await click('.open-settings')
  await check('graphite', 'ffffff')
  assert.equal(await run("document.documentElement.style.getPropertyValue('--ui-brand')"), '#c85177')
  await click('.pref-shell nav button:nth-child(2)')
  // A real pointer sequence also exercises the browser's implicit label activation.
  const wheel = '.pref-row:has(.ui-select[data-value="auto"])'
  await run(`document.querySelector('${wheel}').scrollIntoView({block:'center'})`)
  await pointer(wheel + ' .ui-select')
  await checkMenu()
  await pointer(wheel)
  assert.equal(await run("document.querySelectorAll('.ui-select-list').length"), 0, 'clicking the row gap closes the menu')
  await pointer(wheel)
  assert.equal(await run("document.querySelectorAll('.ui-select-list').length"), 0, 'row gap cannot open the menu')
  await pointer(wheel + ' .ui-select')
  await checkMenu()
  await pointer(wheel + ' .ui-select')
  assert.equal(await run("document.querySelectorAll('.ui-select-list').length"), 0, 'trigger still toggles')
  await click('[data-field=canvasColor] .skin-reset')
  await check('graphite', '191a1d')
  await click('.pref-shell nav button:first-child')
  const saved = join(dir, 'export.json')
  const download = new Promise((resolve) =>
    web.session.once('will-download', (_, item) => {
      item.setSavePath(saved)
      item.once('done', (_, state) => resolve(state))
    })
  )
  await click('.skin-heading button:last-child')
  assert.equal(await download, 'completed')
  const data = JSON.parse(fs.readFileSync(saved, 'utf8'))
  assert.equal(data.accent, '#c85177')
  assert.equal(data.canvas, '#191a1d')
  const custom = { ...data, name: 'Forest', canvas: '#1b261f', accent: '#99bb99' }
  await run(`(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([${JSON.stringify(JSON.stringify(custom))}], 'test.json'))
    const input = document.querySelector('.skin-heading input')
    input.files = transfer.files
    input.dispatchEvent(new Event('change',{bubbles:true}))
  })()`)
  await ready("document.documentElement.dataset.skin.startsWith('local-')")
  await check(await run('document.documentElement.dataset.skin'), '1b261f')
  await click('.skin-divider button')
  await check('graphite', '191a1d')
  nativeTheme.themeSource = 'light'
  await check('jade', 'f3f7f6')
  console.log(
    'PASS: theme selection, OS sync, pixel colors, folder controls, export, import, reload and reset'
  )
}
const fail = (error) => {
  console.error(error)
  app.exit(1)
}
setTimeout(() => fail(Error('Theme test timeout')), 30000)
app.on('quit', () => fs.rmSync(dir, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
