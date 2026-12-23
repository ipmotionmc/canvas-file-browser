// npm run build && node_modules/.bin/electron scripts/test-directory-desktop.cjs
const { app } = require('electron')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'canvas-directory-')))
const profile = join(tmp, 'profile'),
  root = join(tmp, '旅行短片'),
  shots = join(root, '分镜', '第二幕')
mkdirSync(profile)
mkdirSync(shots, { recursive: true })
app.setPath('userData', profile)
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
writeFileSync(join(root, '创意手记.md'), '在雪山脚下等待最后一缕阳光。')
writeFileSync(join(shots, '场景设计.csv'), '场景,画面\n04,雪山倒映在湖面上\n')
// Select a built-in native menu command without opening a blocking OS popup.
let choice = ''
require('electron').Menu.prototype.popup = function ({ callback }) {
  const item = this.items.find((item) => item.enabled && item.label === choice)
  if (!item) throw Error('Missing ' + choice + ' in ' + this.items.map((i) => i.label))
  item.click()
  callback?.()
}
async function test(win) {
  const web = win.webContents
  const run = (code) => web.executeJavaScript(code)
  const until = async (code) => {
    for (let i = 0; i < 110; i++) {
      if (await run('Boolean(' + code + ')')) return
      await wait(50)
    }
    throw Error('timeout ' + code + ' ' + (await run("document.querySelector('.wb-space')?.innerText")))
  }
  await until("document.querySelector('.view-choice')")
  await run(
    `(()=>{const s=JSON.parse(localStorage.getItem('workbench.preferences.v1')||'{}');s.language='zh-CN';localStorage.setItem('workbench.preferences.v1', JSON.stringify(s));window.dispatchEvent(new StorageEvent('storage',{key:'workbench.preferences.v1'}))})()`
  )
  const click = async (selector, count = 1, button = 'left') => {
    await until(`document.querySelector('${selector}')`)
    await wait(145)
    const point = await run(
      `(()=>{const el=document.querySelector('${selector}'),r=el.getBoundingClientRect();const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);if(!el.contains(document.elementFromPoint(x,y)))return {hit:document.elementFromPoint(x,y)?.outerHTML.slice(0,180),x,y};return {x,y}})()`
    )
    if (point.hit) throw Error(JSON.stringify(point))
    for (let i = 1; i <= count; i++) {
      web.sendInputEvent({ type: 'mouseDown', button, clickCount: i, ...point })
      web.sendInputEvent({ type: 'mouseUp', button, clickCount: i, ...point })
      await wait(35)
    }
  }
  const item = (name) => '.directory-entry[title="' + name + '"]'
  choice = '网格'
  await click('.view-choice')
  await click(item('分镜'), 2)
  choice = '列表'
  await click('.view-choice')
  await click(item('第二幕') + ' + .directory-enter')
  await click(item('场景设计.csv'))
  await run(`document.querySelector('${item('场景设计.csv')}').focus()`)
  const key = (keyCode) => {
    for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode })
  }
  key('F2')
  await until("document.querySelector('.directory-rename input')")
  await web.insertText('实拍')
  key('Enter')
  await until(`document.querySelector('${item('实拍.csv')}')`)
  assert.equal(
    require('node:fs').readFileSync(join(shots, '实拍.csv'), 'utf8'),
    '场景,画面\n04,雪山倒映在湖面上\n'
  )
  await click(item('实拍.csv'), 2)
  await until("document.querySelector('.plugin-page:not([hidden]) iframe')")
  choice = '关闭标签页'
  await click('.wb-tab [role=tab]', 1, 'right')
  await until(`document.querySelector('${item('实拍.csv')}')`)
  await click('.directory-up')
  await until(`document.querySelector('${item('第二幕')}')`)
  await click('.directory-path button')
  await until(`document.querySelector('${item('创意手记.md')}')`)
  console.log(
    'PASS desktop mouse double click, enter, deep rename, content integrity, tab context, up, breadcrumb'
  )
}
const fail = (e) => {
  console.error(e)
  app.exit(1)
}
setTimeout(() => fail(Error('timeout')), 25000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_, win) => {
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
require('../out/main/index.js')
