// Build the static site first. Only the local fixture and an isolated profile are used.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const profile = fs.mkdtempSync(join(require('node:os').tmpdir(), 'replay-website-'))
app.setPath('userData', profile)
app.dock?.hide()
app.on('quit', () => fs.rmSync(profile, { recursive: true, force: true }))

async function test() {
  const { preview } = await import('vite')
  const server = await preview({
    configFile: false,
    root: join(__dirname, '..'),
    build: { outDir: 'dist/website' },
    preview: { host: '127.0.0.1', port: 0 },
  })
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const win = new BrowserWindow({
    show: false,
    width: 1260,
    height: 820,
    webPreferences: { backgroundThrottling: false },
  })
  const web = win.webContents
  web.setAudioMuted(true)
  const errors = []
  web.on('console-message', ({ level, message }) => {
    if (level === 'error') errors.push(message)
  })
  const read = (script) => web.executeJavaScript(script)
  const find = (selector) => 'document.querySelector(' + JSON.stringify(selector) + ')'
  const seek = (time) =>
    read(`(() => {
    const slider = document.querySelector('.timeline-line input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider, ${time})
    slider.dispatchEvent(new Event('input',{bubbles:true}))
  })()`)
  async function until(condition) {
    for (let i = 0; i < 200; i++) {
      if (await read('Boolean(' + condition + ')')) return
      await wait(65)
    }
    throw Error('Timeout ' + condition + ' ' + (await read('document.body.innerText.slice(-160)')))
  }
  async function click(selector) {
    const el = find(selector)
    await until(el)
    await read(el + ".scrollIntoView({block:'nearest',behavior:'instant'})")
    await wait(75)
    const { x, y, hit } = await read(`(()=>{
      const el=${el}, r=el.getBoundingClientRect()
      const x=Math.round(r.x+r.width/2), y=Math.round(r.y+r.height/2)
      return {x,y,hit:el.contains(document.elementFromPoint(x,y))}
    })()`)
    assert.ok(hit, selector)
    for (const type of ['mouseDown', 'mouseUp'])
      web.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
    await wait(85)
  }
  await win.loadURL(origin)
  await until(find('.cover-play'))
  assert.equal(
    await read('performance.getEntriesByType("resource").some(e=>e.name.endsWith(".canvas-replay.json"))'),
    false
  )
  await click('.guide-button')
  await click('[aria-label="关闭录制指南"]')
  await click('.cover-play')
  // The prompt types in place. Seeking to an earlier frame must not
  // expose the submitted text via the transcript's full-text checkpoint.
  const prompt = find('[data-typed-text="user"]')
  const bounds = () =>
    read(`(() => {
    const { left, width } = ${prompt}.closest('article').getBoundingClientRect()
    return { left, width }
  })()`)
  await until(prompt + '?.textContent.length > 1')
  const first = await read(prompt + '.textContent')
  const initial = await bounds()
  assert.doesNotMatch(first, /只用现有工程。$/)
  await until(prompt + '.textContent.length > ' + (first.length + 12))
  await click('.play-button')
  const paused = await read(prompt + '.textContent')
  assert.ok(paused.startsWith(first))
  await wait(200)
  assert.equal(await read(prompt + '.textContent'), paused)
  assert.deepEqual(await bounds(), initial)
  await seek(410)
  await until(prompt + '?.textContent.length < ' + paused.length)
  const rewound = await read(prompt + '.textContent')
  assert.ok(rewound && paused.startsWith(rewound))
  assert.deepEqual(await bounds(), initial)
  await click('.play-button')
  await until(prompt + '?.textContent.endsWith("只用现有工程。")')
  await click('.play-button')
  assert.deepEqual(await bounds(), initial)
  assert.equal(await read('document.querySelectorAll(".chat-message").length'), 0)
  assert.equal(await read('document.querySelectorAll("video").length'), 0)
  // The first command runs for ~1 ms in the source, during a normal action.
  // Play through it without seeking first: typing used to hide this whole step.
  const running = find('.tool-steps[data-running=true]')
  const phase = () => read('getComputedStyle(' + running + '.querySelector(".step-spin")).transform')
  await click('.play-button')
  await until(running)
  const moving = await phase()
  await click('.play-button')
  const frozen = await phase()
  const during = await read('Number(' + find('.timeline-line input') + '.value)')
  assert.notEqual(moving, frozen)
  assert.match(await read(running + '.textContent'), /运行命令.*进行中/)
  assert.equal(await read(find('.work-status')), null)
  await wait(185)
  assert.equal(await phase(), frozen)
  await click('.play-button')
  await until(find('.work-status') + '?.textContent.includes("处理结果")')
  await click('.play-button')
  assert.equal(await read(running), null)
  assert.ok(await read('!!' + find('.tool-steps .step-done')))
  assert.match(await read(find('.work-status') + '.textContent'), /处理结果/)
  await seek(during)
  await until(running)
  assert.equal(await phase(), frozen)
  await seek(during - 1000)
  assert.equal(await read(find('.tool-steps')), null)
  await click('[aria-label="下一轮对话"]')
  await until('document.querySelectorAll("[data-typed-text=user]").length===2')
  assert.equal(await read('document.querySelectorAll(".chat-message").length'), 3)
  await click('.tool-steps > button')
  await click('.tool-detail button')
  await until(find('.tool-detail pre') + '?.innerText.length>0')
  await click('.file-link[title="画面/03灯塔.jpg"]')
  await until(find('.full-image') + '?.naturalWidth===1280')
  await click('[aria-label="关闭文件预览"]')
  await click('[aria-label="上一轮对话"]')
  assert.equal(await read('document.querySelectorAll(".chat-message,.tool-steps").length'), 0)
  await click('.chapters')
  await click('.events button:nth-child(8)')
  await until('document.querySelectorAll(".chat-message").length===5')
  await until('document.querySelectorAll(".csv-images img").length===4')
  await until(find('.version-strip') + '?.innerText.includes("v3")')
  await click('.file-link[title="分镜.csv"]')
  await until(find('.version-strip') + '?.innerText.includes("v2")')
  await click('.version-strip button')
  await click('.version-strip [role=option]')
  assert.equal(await read('document.querySelectorAll(".csv-images img").length'), 0)
  await click('[aria-label="关闭文件预览"]')
  await click('.source-time')
  assert.match(await read(find('.timecode') + '.innerText'), /03:15/)
  await click('.source-time')
  const duration = await read(find('.timeline-line input') + '.max')
  await click('[aria-label="演示节奏"]')
  assert.equal(await read('document.querySelectorAll(".pacing-rows input").length'), 20)
  await click('.pacing-footer .primary')
  assert.equal(await read(find('.timeline-line input') + '.max'), duration)
  await click('.operation-toggle')
  await click('[aria-label="关闭过程记录"]')
  await click('[aria-label="成果文件"]')
  await click('.deliverable-links button')
  await until(find('.file-viewer video') + '?.duration===20')
  await click('[aria-label="关闭文件预览"]')
  await until(find('.canvas-count') + '.innerText.includes("12")')
  await click('.exit')
  await click('.cover-film')
  await until(find('.file-viewer video') + '?.currentTime>0')
  await click('.exit')
  await click('.case-grid button:nth-child(2)')
  await click('.cover-play')
  await until(find('.chat-panel'))
  await click('.chapters')
  await click('.events button:nth-child(3)')
  await until(find('.chat-message'))
  await click('[aria-label="嵌入官网"]')
  const embed = await read(find('.embed-actions a') + '.href')
  assert.ok(embed.startsWith(origin + '/?embed=1&case=breakup-drama-1'))
  win.setContentSize(390, 844)
  await win.loadURL(embed)
  await click('.cover-play')
  await click('.mobile-tabs button')
  assert.equal(await read('document.body.scrollWidth<=innerWidth'), true)
  await click('.mobile-tabs button:nth-child(2)')
  await until(find('.shared-file-canvas canvas') + '.clientWidth>0')
  assert.deepEqual(errors, [])
  console.log('Gallery, native recording, versions, pacing, media, agent, embed and mobile layout passed')
  win.destroy()
  server.httpServer.close()
}
app
  .whenReady()
  .then(test)
  .then(
    () => app.quit(),
    (error) => {
      console.error(error)
      app.exit(1)
    }
  )
