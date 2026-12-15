// npm run build && node_modules/.bin/electron scripts/test-project-search.cjs
const { app } = require('electron')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'canvas-find-')))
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
writeFileSync(
  join(shots, '湖畔.seed.json'),
  JSON.stringify({
    format: 'canvas-file-browser/media-seed',
    version: 1,
    kind: 'image',
    model: 'nano-banana-2',
    seedId: crypto.randomUUID(),
    prompt: '低机位远景，清晨的雪山与湖岸，水面薄雾，暖色日光。',
    references: [{ path: '色彩参考.png', kind: 'image' }],
    outputName: '湖畔.png',
    parameters: { imageSize: '2K', aspectRatio: '16:9' },
  })
)
async function test(win) {
  const web = win.webContents
  const run = (code) => web.executeJavaScript(code)
  const until = async (code) => {
    for (let i = 0; i < 110; i++) {
      if (await run('Boolean(' + code + ')')) return
      await wait(50)
    }
    throw Error('timeout ' + code + ' ' + (await run("document.querySelector('.project-find')?.innerText")))
  }
  const snap = async (name) => {
    if (!process.env.SEARCH_CAPTURE_DIR) return
    await wait(220)
    writeFileSync(
      join(process.env.SEARCH_CAPTURE_DIR, name + '.png'),
      (await web.capturePage()).resize({ width: 1120 }).toPNG()
    )
  }
  await until("!!document.querySelector('.project-search-open')")
  await run("document.querySelector('.project-search-open').click()")
  await until("document.activeElement.matches('.ps-input input')")
  await run(
    `(()=>{const s=JSON.parse(localStorage.getItem('workbench.preferences.v1')||'{}');s.language='zh-CN';localStorage.setItem('workbench.preferences.v1', JSON.stringify(s));window.dispatchEvent(new StorageEvent('storage',{key:'workbench.preferences.v1'}))})()`
  )
  await snap('idle')
  await web.insertText('雪山')
  await until("document.querySelectorAll('#ps-results button').length===3")
  await snap('results')
  async function filterBy(field) {
    await run("document.querySelectorAll('.ps-filters .ui-select')[1].click()")
    await until("document.querySelector('.ui-select-list:popover-open')")
    await snap('filter')
    await run(`document.querySelector('.ui-select-list [data-value="${field}"]').click()`)
    await until(field==='prompt'
      ? "document.querySelectorAll('#ps-results button').length===1 && document.querySelector('#ps-results b').innerText.includes('湖畔')"
      : "document.querySelectorAll('#ps-results button').length===2")
  }
  await filterBy('prompt')
  await filterBy('body')
  await run("document.querySelector('.ps-input input').focus()")
  const press = (keyCode) => {
    for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode })
  }
  press('Down')
  await until("document.querySelector('#ps-results [aria-selected=true] b')?.innerText==='场景设计.csv'")
  await run(
    `(()=>{ const ctx=document.getElementById('stage').getContext('2d');const fill=ctx.fillText.bind(ctx);window.seen=[];ctx.fillText=(str,...args)=>{if(str==='场景设计.csv')seen.push(args[0]);return fill(str,...args)}})()`
  )
  press('Enter')
  await until("document.querySelector('.project-find')?.dataset.expanded==='false'")
  await until('window.seen.length>0')
  await wait(850)
  await snap('found')
  assert.equal(await run("document.querySelector('.ps-count').innerText"), '2 / 2')
  await run("document.querySelector('.ps-next').click()")
  await until("document.querySelector('.ps-count').innerText==='1 / 2'")
  await wait(850)
  await snap('wrapped')
  await run("document.querySelector('.ps-prev').click()")
  await until("document.querySelector('.ps-count').innerText==='2 / 2'")
  await wait(800)
  press('Escape')
  await until("!document.querySelector('.project-find')")
  assert.equal(await run("document.querySelectorAll('.csv-view').length"), 0)
  await run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'f',ctrlKey:true,shiftKey:true}))")
  await until("document.activeElement.matches('.ps-input input')")
  await web.insertText('湖畔')
  await until("document.querySelector('#ps-results b')?.innerText.includes('湖畔')")
  await run("document.querySelector('.ps-next').click()")
  await until("document.querySelector('.ps-count').innerText==='1 / 1'")
  console.log('PASS: desktop search, prompt and body filters, arrow navigation and canvas focus')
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
