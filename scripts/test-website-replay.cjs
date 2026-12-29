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
    // There is no account service here. The preview would answer its address with the home page.
    plugins: [{ name: 'no-account', configurePreviewServer: ({ middlewares }) => {
      middlewares.use('/canvas/api', (_request, response) => { response.statusCode = 404; response.end() })
    } }],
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
  const read = (script) =>
    web.executeJavaScript(script).catch((cause) => {
      throw new Error('Replay assertion failed in ' + script.slice(0, 140), { cause })
    })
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
  const inspectionOrigin = () =>
    read(`[
    document.querySelector('.timeline-line input').value,
    document.querySelector('.scene .file-viewer')?.ariaLabel,
    document.querySelector('.canvas-count')?.innerText
  ]`)
  const originalView = await inspectionOrigin()
  await click('[aria-label="成果文件"]')
  await click('.deliverable-links button')
  await until(find('.replay-inspection video') + '?.duration===20')
  await click('[aria-label="下一个文件"]')
  await until(find('.replay-inspection nav div') + '.innerText.includes("2 / 12")')
  await click('[aria-label="上一个文件"]')
  await until(find('.replay-inspection video') + '?.duration===20')
  await click('.replay-inspection [aria-label="关闭文件预览"]')
  assert.deepEqual(await inspectionOrigin(), originalView)
  await click('[aria-label="成果文件"]')
  await click('.file-query input')
  await web.insertText('.jpg')
  await until('document.querySelectorAll(".deliverable-links button").length === 4')
  await click('.deliverable-links button')
  await until(find('.replay-inspection .full-image') + '?.alt.includes("01日落")')
  web.sendInputEvent({ type: 'keyDown', keyCode: 'Right' })
  web.sendInputEvent({ type: 'keyUp', keyCode: 'Right' })
  await until(find('.replay-inspection .full-image') + '?.alt.includes("02红帆")')
  assert.ok(await read(find('.replay-inspection nav div') + '.innerText.includes("2 / 4")'))
  web.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  web.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await until('!' + find('.replay-inspection'))
  assert.deepEqual(await inspectionOrigin(), originalView)
  await seek(duration)
  await until(find('.canvas-count') + '?.innerText.includes("12")')
  await click('.exit')
  await click('.cover-film')
  await until(find('.file-viewer video') + '?.currentTime>0')
  await click('.exit')
  await click('.cover-play')
  await click('[aria-label="暂停回放"]')
  await seek(21000)
  await click('.exit')
  await until(find('.cover-resume') + '?.innerText.includes("00:21")')
  await win.loadURL(origin)
  await until(find('.cover-resume'))
  await click('.cover-resume')
  await until(find('.timeline-line input') + '?.valueAsNumber > 21100')
  assert.ok(await read(find('.timeline-line input') + '.valueAsNumber < 24500'))
  await click('.exit')
  await click('.cover-play')
  await until(find('.timeline-line input') + '?.valueAsNumber < 4000')
  await click('.exit')
  assert.equal(await read(find('.cover-resume')), null)
  // Present the fixture's real MP4 as a final cut, as in a published showcase.
  // Import an in-memory copy to leave the public demo and build untouched.
  await read(`(async () => {
    const bundle = await (await fetch('lighthouse.canvas-replay.json')).json()
    const film = bundle.operations.findLast(op => op.type === 'viewer.opened').data
    bundle.presentation.segments.push({
      id: 'lead-in', label: '交付成片', kind: 'hold', duration: 2200,
      from: bundle.sourceDuration, to: bundle.sourceDuration,
    }, {
      id: 'chapter-screening', label: '成片', kind: 'hold', duration: 20000,
      from: bundle.sourceDuration, to: bundle.sourceDuration, previewVersionId: film.versionId,
    })
    const files = new DataTransfer()
    files.items.add(new File([JSON.stringify(bundle)], 'test.canvas-replay.json'))
    const input = document.querySelector('input[type=file][accept=".json"]')
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  const slider = find('.timeline-line input')
  const video = find('.asset-stage video')
  const position = () => read(slider + '.valueAsNumber')
  const advancing = async () => {
    await until(find('[aria-label="暂停回放"]'))
    await until(slider + '.valueAsNumber > ' + ((await position()) + 120))
  }
  await click('[aria-label="下一章节"]')
  await until(find('[aria-label="播放回放"]'))
  await click('.play-button')
  await click('[aria-label="下一章节"]')
  await advancing()
  await click('.chapters')
  await click('[aria-label="关闭章节目录"]')
  await advancing()
  await click('.chapters')
  await click('.events button:nth-child(2)')
  await advancing()
  const max = await read('Number(' + slider + '.max)')
  const box = await read(slider + '.getBoundingClientRect().toJSON()')
  const point = (fraction) => ({
    x: Math.round(box.x + fraction * box.width),
    y: Math.round(box.y + box.height / 2),
    button: 'left',
    clickCount: 1,
  })
  async function scrub() {
    web.sendInputEvent({ type: 'mouseDown', ...point(0.2) })
    await until(find('[aria-label="播放回放"]'))
    web.sendInputEvent({ type: 'mouseMove', ...point(0.93), modifiers: ['leftButtonDown'] })
    await until(video + '?.readyState >= 2 && ' + video + '.paused')
    const held = await position()
    assert.ok(Math.abs(held / max - 0.93) < 0.02)
    await wait(100)
    assert.equal(await position(), held)
    web.sendInputEvent({ type: 'mouseUp', ...point(0.93) })
  }
  await scrub()
  await advancing()
  await until('!' + video + '.paused')
  await seek(max - 17000)
  await until(video + '.currentTime >= 3 && ' + video + '.currentTime < 5')
  await advancing()
  web.sendInputEvent({ type: 'mouseMove', ...point(0.76) })
  await until(find('.time-preview'))
  // A full-width film must not paint over a tooltip from the transport.
  assert.ok(
    await read(`(() => {
    const tip = document.querySelector('.time-preview')
    const r = tip.getBoundingClientRect()
    tip.style.pointerEvents = 'auto'
    const visible = tip.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    tip.style.removeProperty('pointer-events')
    return visible
  })()`)
  )
  await click('.asset-filename')
  await until(find('.replay-inspection video') + '?.readyState >= 2')
  const inspectedTime = await read(find('.replay-inspection video') + '.currentTime')
  assert.ok(Math.abs(inspectedTime - (await read(video + '.currentTime'))) < 0.12)
  assert.equal(await read(video + '.paused'), true)
  await click('.replay-inspection nav button')
  await advancing()
  await click('.asset-play-surface')
  await until(video + '.paused')
  await scrub()
  await wait(180)
  assert.equal(await read(video + '.paused'), true)
  await click('.asset-play-surface')
  await advancing()
  await read(video + ".dispatchEvent(new Event('error'))")
  await until(find('.asset-error'))
  const interrupted = await position()
  await wait(170)
  assert.equal(await position(), interrupted)
  await click('.asset-error button')
  await until(video + '?.readyState >= 2 && !' + video + '.paused')
  await advancing()
  // Presentation layers must not resize the underlying canvas or restart the decoder.
  const canvas = find('.shared-file-canvas canvas')
  const width = await read(canvas + '.clientWidth')
  await read('window.stagedFilm = ' + video + ', true')
  await click('[aria-label="显示对话"]')
  assert.equal(await read(canvas + '.clientWidth'), width)
  await click('[aria-label="展开成片"]')
  assert.equal(await read('window.stagedFilm === ' + video), true)
  await seek(max - 440)
  await until(find('.studio-closing'))
  await click('.closing-actions button:first-child')
  await until(video + '?.currentTime > 0 && ' + video + '.currentTime < 3')
  await seek(max - 440)
  await until(find('.studio-closing'))
  await click('.closing-actions button:last-child')
  assert.equal(await read(find('.studio-closing')), null)
  // Chromium serializes range values at a lower precision than the max attribute.
  assert.ok(Math.abs((await position()) - max) < 0.001)
  // A pause holds the camera. A seek cancels the approach.
  if (!(await read("matchMedia('(prefers-reduced-motion: reduce)').matches"))) {
    await seek(max - 21900)
    await click('.play-button')
    await until(find('.canvas-surface[data-framing]'))
    await until(slider + '.valueAsNumber > ' + (max - 21050))
    await click('.play-button')
    const paused = await position()
    await wait(200)
    assert.equal(await position(), paused)
    assert.equal(await read(find('.canvas-surface[data-framing]')), null)
    await seek(max - 19000)
    assert.equal(await read(find('.canvas-surface[data-framing]')), null)
  }
  // A phone showing the chat tab must never flash the hidden canvas during
  // the cut. Keep the same warmed decoder without a second fetch or restart.
  win.setContentSize(390, 844)
  await seek(max - 20600)
  await click('.mobile-tabs button')
  await until(find('.workspace[data-chat=true]'))
  await until(find('.asset-preview.warming[inert] video') + '?.readyState >= 2')
  assert.ok(await read(video + '.paused && ' + video + '.muted'))
  await read('window.stagedFilm = ' + video + ', true')
  await click('.play-button')
  await until(find('.workspace[data-screening=true] video') + '?.currentTime > 0.25')
  assert.equal(await read('window.stagedFilm === ' + video), true)
  assert.equal(await read('window.stagedFilm.muted'), false)
  await click('.asset-preview [aria-label="静音"]')
  assert.equal(await read('window.stagedFilm.muted'), true)
  await click('.asset-preview [aria-label="播放原声"]')
  assert.equal(await read('window.stagedFilm.muted'), false)
  assert.equal(await read("getComputedStyle(document.querySelector('.asset-frame')).transform"), 'none')
  assert.equal(
    await read("getComputedStyle(document.querySelector('.asset-preview'),'::before').opacity"),
    '1'
  )
  await click('.play-button')
  // A landscape phone narrower than the old 760px breakpoint should keep
  // both panes and the already-buffered movie, even across repeated turns.
  const beforeRotation = await position()
  win.setContentSize(667, 375)
  await until('innerWidth === 667 && ' + find('.mobile-tabs') + '.clientWidth === 0')
  await click('[aria-label="显示对话"]')
  await until(find('.chat-panel') + '.clientWidth > 0 && ' + find('.canvas-column') + '.clientWidth > 0')
  assert.equal(await read('document.body.scrollWidth <= innerWidth'), true)
  assert.equal(await read('window.stagedFilm === ' + video), true)
  win.setContentSize(390, 844)
  await until('innerWidth === 390 && ' + find('.landscape-action') + '.clientWidth > 0')
  assert.equal(await position(), beforeRotation)
  await click('[aria-label="展开成片"]')
  win.setContentSize(1260, 820)
  await seek(max - 5500)
  await seek(max)
  assert.equal(await read(find('.studio-closing')), null)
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
  // A narrow desktop still starts upright. On a touch phone the very first
  // playback opens both panes without requesting fullscreen or orientation.
  await win.loadURL(origin)
  await read("Object.defineProperty(document, 'fullscreenEnabled', {value:false}), true")
  const phone = find('.phone-viewport iframe')
  const inside = (selector) => phone + '?.contentDocument?.querySelector(' + JSON.stringify(selector) + ')'
  await read("Object.defineProperty(navigator, 'maxTouchPoints', {value:0,configurable:true}), true")
  await click('.cover-play')
  await until(inside('.landscape-action') + '?.clientWidth > 0')
  await read(inside('.exit') + '.click()')
  await until(find('.gallery'))
  await read("Object.defineProperty(navigator, 'maxTouchPoints', {value:5}), true")
  await read("Object.defineProperty(screen, 'width', {value:390}), true")
  await click('.cover-play')
  await until(phone + '?.clientWidth > 700 && ' + inside('.exit-landscape'))
  await until(inside('.chat-panel') + '.clientWidth > 0 && ' + inside('.canvas-column') + '.clientWidth > 0')
  await read(inside('.play-button') + '.click()')
  await until(inside('[aria-label="播放回放"]'))
  const pausedAt = await read(inside('.timeline-line input') + '.valueAsNumber')
  await read('window.phonePlayer = ' + inside('.experience') + ', true')
  win.setContentSize(667, 375)
  await until(phone + '.clientWidth === 667')
  win.setContentSize(390, 844)
  await until(phone + '.clientWidth > 700')
  await read(inside('.exit-landscape') + '.click()')
  await until(phone + '.clientWidth === 390 && ' + inside('.mobile-tabs') + '.clientWidth > 0')
  win.setContentSize(375, 700)
  await until(phone + '.clientWidth === 375 && ' + inside('.mobile-tabs') + '.clientWidth > 0')
  await read(inside('.landscape-action') + '.click()')
  await until(phone + '.clientWidth === 700 && ' + inside('.exit-landscape'))
  assert.equal(await read('window.phonePlayer === ' + inside('.experience')), true)
  assert.equal(await read(inside('.timeline-line input') + '.valueAsNumber'), pausedAt)
  await read(inside('.exit') + '.click()')
  await until(find('.gallery'))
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
