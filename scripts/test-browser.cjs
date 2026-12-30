// npm run build && node_modules/.bin/electron scripts/test-browser.cjs
// The agent's browser with a real window, real pages and the real Codex protocol. A stand-in CLI asks for each action.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-browser-')))
const profile = join(tmp, 'profile'), root = join(tmp, 'project')
mkdirSync(profile)
mkdirSync(join(root, '素材'), { recursive: true })
for (const name of ['脚本', '人物']) writeFileSync(join(root, '素材', name + '.md'), '# ' + name)
writeFileSync(join(tmp, 'outside.txt'), 'private')
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
process.env.PATH = tmp + delimiter + process.env.PATH

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const page = `<!doctype html><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1"><title>工作台</title><style>body{margin:0;font:16px sans-serif}section{padding:12px}button,input,select{font:inherit}</style>
<section><button id=go>开始</button> <a href="/second">下一页</a> <a href="/popup" target=_blank>新窗口</a> <button id=ask>删除记录</button> <button id=covered>被挡住</button>
<label>标题 <input id=title value="旧标题"></label> <input type=password placeholder=密码 value=secret> <label><input type=checkbox id=ok> 同意</label>
<select id=kind aria-label=类型><option value=a>图片</option><option value=b>视频</option></select> <input type=date id=day aria-label=日期>
<div id=editor contenteditable role=textbox aria-label=正文 style="border:1px solid;min-height:30px">旧正文</div>
<input type=file id=file multiple style="display:none"><button id=pick>选择文件</button> <button id=save>导出表格</button>
<img src="/picture" alt=海报 style="width:200px;height:120px"> <x-card></x-card> <iframe src="/frame" style="width:260px;height:60px"></iframe>
<div id=drag draggable=true style="width:60px;height:40px;background:tomato" role=button aria-label=卡片>卡</div><div id=drop role=button aria-label=回收站 style="width:160px;height:60px;background:#ddd">放这里</div>
<p id=log></p></section><div style="height:2200px"></div><p>页面底部</p>
<script>const log=t=>{document.querySelector('#log').textContent+=t+';'}
go.onclick=e=>log('开始'+e.isTrusted);ask.onclick=()=>log('确认'+confirm('真的删除吗？'));title.oninput=()=>log('标题='+title.value);ok.onchange=()=>log('同意='+ok.checked)
kind.onchange=()=>log('类型='+kind.value);day.onchange=()=>log('日期='+day.value);title.onkeydown=e=>{if(e.key==='Enter')log('回车')}
pick.onclick=()=>file.click();file.onchange=()=>log('文件='+[...file.files].map(f=>f.name));save.onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['a,b']));a.download='表格.csv';a.click()}
drag.ondragstart=e=>e.dataTransfer.setData('text/plain','卡片');drop.ondragover=e=>e.preventDefault();drop.ondrop=e=>log('放下='+e.dataTransfer.getData('text/plain'))
customElements.define('x-card',class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'open'}).innerHTML='<button>影子按钮</button>';this.shadowRoot.querySelector('button').onclick=()=>log('影子')}})
const r=covered.getBoundingClientRect(),c=document.createElement('div');c.setAttribute('aria-label','遮罩');c.style.cssText='position:absolute;background:#0003;left:'+r.left+'px;top:'+r.top+'px;width:'+r.width+'px;height:'+r.height+'px';document.body.append(c)
console.warn('一条日志')</script>`
const server = createServer((req, res) => {
  const send = (type, body, headers = {}) => { res.writeHead(200, { 'content-type': type, ...headers }); res.end(body) }
  if (req.url === '/picture') return send('image/png', PNG)
  if (req.url === '/file') return send('application/zip', Buffer.alloc(300000, 1), { 'content-disposition': 'attachment; filename="material.zip"' })
  if (req.url === '/frame') return send('text/html; charset=utf8', '<button onclick="parent.document.querySelector(\'#log\').textContent+=\'内嵌;\'">内嵌按钮</button>')
  if (req.url === '/second') return send('text/html; charset=utf8', '<title>第二页</title><h1>第二页内容</h1><a href="/">回到首页</a>')
  if (req.url === '/popup') return send('text/html; charset=utf8', '<title>弹出页</title><p>弹出页内容</p>')
  // A banner arrives while the pointer is on its way.
  if (req.url === '/shift') return send('text/html; charset=utf8', '<title>移动</title><div id=top></div><button style="margin:300px 0 0 400px" onclick="p.textContent=`点中`">目标</button><button onclick="p.textContent=`点错`" style="display:block;margin-left:380px;width:200px;height:200px">旁边</button><p id=p></p><script>let n;document.addEventListener("mousemove",()=>{n??=setTimeout(()=>top.document.querySelector("#top").style.height="60px",0)})</script>')
  if (req.url === '/late') return send('text/html; charset=utf8', '<title>稍后</title><p id=a>加载中</p><script>setTimeout(()=>a.textContent="加载完成",900)</script>')
  send('text/html; charset=utf8', page)
})

// The stand-in speaks the app-server protocol and leaves every decision to this script.
writeFileSync(join(tmp, 'codex'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli 99.1.0'); process.exit(0) }
const fs = require('node:fs'), base = ${JSON.stringify(tmp)}
const send = data => console.log(JSON.stringify(data))
let tools = [], next = 100
const waiting = new Map()
const call = args => new Promise(ok => { const id = next++; waiting.set(id, ok); send({ id, method: 'item/tool/call', params: { threadId: 't1', turnId: 'u1', callId: 'c' + id, tool: 'workspace_browser', arguments: args } }) })
// The wait for the next step would keep this process alive after the client has gone.
require('node:readline').createInterface({ input: process.stdin }).on('close', () => process.exit()).on('line', async line => {
 const m = JSON.parse(line)
 if (m.method === undefined) { waiting.get(m.id)?.(m.result); return }
 if (m.id === undefined) return
 if (m.method === 'thread/start') { tools = m.params.dynamicTools ?? []; fs.writeFileSync(base + '/tools.json', JSON.stringify(tools)); return send({ id: m.id, result: { thread: { id: 't1' }, model: 'test' } }) }
 if (m.method === 'thread/resume') return send({ id: m.id, result: { thread: { id: 't1' }, model: 'test' } })
 if (m.method !== 'turn/start') return send({ id: m.id, result: { data: [] } })
 send({ id: m.id, result: { turn: { id: 'u1' } } })
 const spent = { inputTokens: 40000, cachedInputTokens: 0, outputTokens: 500, totalTokens: 40500 }
 // Requests arrive as files, so the test decides each step from the last answer.
 for (let n = 1;; n++) {
  while (!fs.existsSync(base + '/ask-' + n)) await new Promise(r => setTimeout(r, 15))
  await new Promise(r => setTimeout(r, 10))
  const args = JSON.parse(fs.readFileSync(base + '/ask-' + n))
  fs.rmSync(base + '/ask-' + n)
  if (args.end) break
  const result = await call(args)
  send({ method: 'thread/tokenUsage/updated', params: { threadId: 't1', turnId: 'u1', tokenUsage: { total: spent, last: spent, modelContextWindow: 200000 } } })
  fs.writeFileSync(base + '/tmp-' + n, JSON.stringify(result)); fs.renameSync(base + '/tmp-' + n, base + '/answer-' + n)
 }
 send({ method: 'item/completed', params: { threadId: 't1', item: { type: 'agentMessage', id: 'done' + Date.now(), text: '网页任务完成' } } })
 send({ method: 'turn/completed', params: { threadId: 't1', turn: { id: 'u1', status: 'completed' } } })
})
`, { mode: 0o700 })

let step = 'start', count = 0
async function test(win) {
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  const site = 'http://127.0.0.1:' + server.address().port
  const web = win.webContents
  const run = code => web.executeJavaScript(code)
  const until = async (code, label = code) => {
    for (let n = 0; n < 250; n++) { if (await run('!!(' + code + ')').catch(() => false)) return; await wait(40) }
    throw Error('Timeout: ' + label + ' ' + await run("(document.querySelector('.wb-browser')?.innerText??'')+' | '+document.body.innerText.slice(-500)"))
  }
  const shot = async name => { if (process.env.BOHU_TEST_SHOT) { await wait(500); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await win.capturePage()).toPNG()) } }
  const prompt = async text => {
    await run(`(()=>{const el=document.querySelector('#agent-prompt');el.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(text)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
    await wait(80)
    await run("document.querySelector('#agent-prompt').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))")
  }
  const ask = args => {
    const n = ++count
    writeFileSync(join(tmp, 'ask.tmp'), JSON.stringify(args)); require('node:fs').renameSync(join(tmp, 'ask.tmp'), join(tmp, 'ask-' + n))
    return n
  }
  const answer = async (n, args) => {
    const path = join(tmp, 'answer-' + n)
    for (let i = 0; i < 1500 && !existsSync(path); i++) await wait(20)
    if (!existsSync(path)) throw Error('No answer to ' + JSON.stringify(args) + '\n' + await run("document.body.innerText.slice(-700)"))
    const { success, contentItems } = JSON.parse(readFileSync(path, 'utf8'))
    return { ok: success, text: contentItems[0].text, image: contentItems[1]?.imageUrl, ...(success && { data: JSON.parse(contentItems[0].text) }) }
  }
  const raw = args => { step = JSON.stringify(args); return answer(ask(args), args) }
  const act = async args => { const result = await raw(args); assert.ok(result.ok, step + ' → ' + result.text); return result.data }
  const refused = async (args, pattern) => { const result = await raw(args); assert.equal(result.ok, false, step + ' should fail: ' + result.text.slice(0, 200)); assert.match(result.text, pattern) }
  const seen = data => data.untrustedPage
  const ref = (data, pattern) => { const line = seen(data).elements.find(e => pattern.test(e)); assert.ok(line, pattern + ' in ' + seen(data).elements.join('\n')); return Number(/^\[(\d+)]/.exec(line)[1]) }

  await until("document.querySelector('#agent-prompt') && document.querySelector('.agent-choice,.agent-model')", 'composer')
  await prompt('打开工作台')
  step = 'first'
  let data = await act({ action: 'open', url: site + '/' })
  const tools = JSON.parse(readFileSync(join(tmp, 'tools.json'), 'utf8'))
  assert.ok(tools.some(t => t.name === 'workspace_browser' && /click/.test(JSON.stringify(t.inputSchema))))
  assert.equal(seen(data).title, '工作台')
  assert.ok(seen(data).elements.some(e => /password input "密码" filled/.test(e)))
  assert.ok(!JSON.stringify(data).includes('secret'))
  assert.ok(seen(data).canScrollDown)
  await until("document.querySelector('.browser-control')?.textContent.includes('唐伯虎')", 'control bar')

  // Clicks are real input, through shadow roots and frames too.
  data = await act({ action: 'click', ref: ref(data, /button "开始"/) })
  assert.match(seen(data).text, /开始true/)
  data = await act({ action: 'click', ref: ref(data, /影子按钮/) })
  data = await act({ action: 'click', ref: ref(data, /内嵌按钮/) })
  assert.match(seen(data).text, /影子;内嵌/)
  await refused({ action: 'click', ref: ref(data, /被挡住/) }, /挡住/)
  await refused({ action: 'click', ref: 99999 }, /重新读取/)
  const picture = await raw({ action: 'screenshot' })
  assert.match(picture.image, /^data:image\/jpeg;base64,/)
  assert.ok(picture.data.width > 300 && picture.data.width <= 1400)
  await shot('browser')

  // Panels stay in front of the page: it steps aside, with a picture in its place, and goes on working.
  const shown = () => win.contentView.children.some(v => v.getVisible())
  const settled = async (want, label) => { for (let n = 0; n < 100; n++) { if (shown() === want) return; await wait(30) } throw Error(label) }
  const over = sel => run(`(()=>{const a=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(),b=document.querySelector('.browser-viewport').getBoundingClientRect();return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top})()`)
  assert.ok(shown())
  for (const [button, panel] of [['.context-meter', '.context-card'], ['.agent-choice,.agent-model', '.agent-menu']]) {
    step = panel
    await until(`document.querySelector('${button}')`)
    await run(`document.querySelector('${button}').click()`)
    await until(`document.querySelector('${panel}')`)
    // Wide enough to reach the page, as in a small window.
    await run(`document.querySelector('${panel}').style.width='900px'`)
    assert.ok(await over(panel))
    await settled(false, 'The page still covers the panel')
    await until("document.querySelector('.browser-still')?.naturalWidth>300", 'picture of the page')
    await shot('under-' + panel.slice(1))
    data = await act({ action: 'click', ref: ref(data, /button "开始"/) })
    assert.ok(!shown())
    await run("document.querySelector('.browser-viewport').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))")
    await settled(true, 'The page did not come back')
    await until("!document.querySelector('.browser-still')", 'picture gone')
  }
  // So does a menu over it.
  step = 'menu'
  await run("(b=>b.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:b.getBoundingClientRect().left+4,clientY:b.getBoundingClientRect().top+4})))(document.querySelector('.wb-tab'))")
  await until("document.querySelector('.canvas-menu')")
  await run("document.querySelector('.canvas-menu').style.height='300px'")
  assert.ok(await over('.canvas-menu'))
  await settled(false, 'The page still covers the menu')
  await shot('under-menu')
  await wait(300); assert.ok(await run("!!document.querySelector('.canvas-menu')"), 'the menu stays while the page steps aside')
  await run("document.querySelector('.canvas-menu-layer').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))")
  await settled(true, 'The page did not come back'); await until("!document.querySelector('.browser-still')", 'picture gone')
  // One that does not reach the page leaves it alone.
  await run("document.querySelector('.context-meter').click()")
  await until("document.querySelector('.context-card')")
  await run("document.querySelector('.context-card').style.width='60px'")
  await wait(500)
  assert.ok(!await over('.context-card') && shown())
  await run("document.querySelector('.context-meter').click()")
  await settled(true, 'The page did not come back')

  // Fields
  const title = ref(data, /text input "标题"/)
  data = await act({ action: 'type', ref: title, text: '新标题', submit: true })
  assert.match(seen(data).text, /标题=新标题;回车/)
  data = await act({ action: 'type', ref: title, text: '二', append: true })
  assert.match(seen(data).text, /标题=新标题二/)
  data = await act({ action: 'type', ref: ref(data, /正文/), text: '新的正文' })
  assert.ok(seen(data).text.includes('新的正文') && !seen(data).text.includes('旧正文'))
  data = await act({ action: 'select', ref: ref(data, /类型/), values: ['视频'] })
  data = await act({ action: 'type', ref: ref(data, /date input/), text: '2026-12-31' })
  data = await act({ action: 'click', ref: ref(data, /checkbox input/) })
  assert.match(seen(data).text, /类型=b;日期=2026-12-31;同意=true/)
  await refused({ action: 'type', ref: ref(data, /date input/), text: '明天' }, /格式/)
  data = await act({ action: 'drag', ref: ref(data, /"卡片"/), toRef: ref(data, /回收站/) })
  assert.match(seen(data).text, /放下=卡片/)

  // Dialogs hold the page until they are answered.
  data = await act({ action: 'click', ref: ref(data, /删除记录/) })
  assert.equal(data.dialog.message, '真的删除吗？')
  assert.equal((await act({ action: 'read' })).dialog.type, 'confirm')
  data = await act({ action: 'dialog', accept: true })
  assert.match(seen(data).text, /确认true/)

  // Files in both directions
  data = await act({ action: 'upload', ref: ref(data, /选择文件/), files: ['素材/脚本.md'] })
  data = await act({ action: 'upload', ref: ref(data, /file input/), files: ['素材/人物.md', '素材/脚本.md'] })
  assert.match(seen(data).text, /文件=脚本\.md;文件=人物\.md,脚本\.md/)
  await refused({ action: 'upload', ref: ref(data, /file input/), files: ['../outside.txt'] }, /当前项目/)
  let file = await act({ action: 'download', ref: ref(data, /image "海报"/), folder: '素材', name: '海报' })
  assert.equal(file.savedTo.replaceAll('\\', '/'), '素材/海报.png')
  assert.deepEqual(readFileSync(join(root, '素材', '海报.png')), PNG)
  file = await act({ action: 'download', ref: ref(data, /导出表格/) })
  assert.equal(readFileSync(join(root, file.savedTo), 'utf8'), 'a,b')
  file = await act({ action: 'download', url: site + '/file' })
  assert.equal(readFileSync(join(root, '下载', 'material.zip')).length, 300000)
  file = await act({ action: 'download', url: site + '/file' })
  assert.equal(file.name, 'material (2).zip')
  await refused({ action: 'download', url: site + '/file', folder: '../elsewhere' }, /当前项目/)
  // A click that turns out to be a download says so.
  data = await act({ action: 'click', ref: ref(data, /导出表格/) })
  await until("[...document.querySelectorAll('.browser-downloads [data-state=completed]')].length>2", 'downloads')

  // Pages and tabs
  data = await act({ action: 'scroll', direction: 'down', amount: 10 })
  assert.match(seen(data).text, /页面底部/)
  data = await act({ action: 'read', full: true })
  assert.match(seen(data).text, /开始true[\s\S]*页面底部/)
  data = await act({ action: 'click', ref: ref(data, /下一页/) })
  assert.equal(seen(data).title, '第二页')
  data = await act({ action: 'back' })
  assert.equal(seen(data).title, '工作台')
  const first = data.tab
  data = await act({ action: 'click', ref: ref(data, /新窗口/) })
  assert.ok(data.openedTab)
  assert.match(seen(data).text, /弹出页内容/)
  assert.equal((await act({ action: 'tabs' })).tabs.length, 2)
  await until("document.querySelectorAll('.browser-tab').length===2", 'two tabs')
  await act({ action: 'close' })
  data = await act({ action: 'read', tab: first })
  assert.equal(seen(data).title, '工作台')

  // Out of sight the page still renders, accepts input and gives pictures.
  data = await act({ action: 'open', url: site + '/', newTab: true, background: true })
  const hidden = data.tab
  assert.notEqual(hidden, first)
  data = await act({ action: 'click', ref: ref(data, /button "开始"/) })
  assert.match(seen(data).text, /开始true/)
  assert.ok((await raw({ action: 'screenshot' })).image.length > 2000)
  assert.equal((await act({ action: 'tabs' })).tabs.find(t => t.visible).tab, first)
  data = await act({ action: 'open', url: site + '/late' })
  data = await act({ action: 'wait', text: '加载完成' })
  assert.match(seen(data).text, /加载完成/)

  data = await act({ action: 'open', url: site + '/shift' })
  data = await act({ action: 'click', ref: ref(data, /目标/) })
  assert.match(seen(data).text, /点中/)

  // Development
  await act({ action: 'show', tab: first })
  data = await act({ action: 'viewport', width: 390, height: 844 })
  assert.deepEqual(seen(data).size, { width: 390, height: 844 })
  assert.equal((await raw({ action: 'screenshot' })).data.width, 390)
  data = await act({ action: 'click', ref: ref(data, /button "开始"/) })
  assert.match(seen(data).text, /开始true/)
  // Larger than the panel it is drawn smaller, and what is clicked is still what was meant: by number and by the picture.
  data = await act({ action: 'viewport', width: 2400, height: 1500 })
  assert.deepEqual(seen(data).size, { width: 2400, height: 1500 })
  await act({ action: 'evaluate', script: "window.at=[];addEventListener('mousedown',e=>at.push([e.clientX,e.clientY,e.target.textContent.trim().slice(0,4)]),true)" })
  const middle = JSON.parse((await act({ action: 'evaluate', script: "(r=>[r.x+r.width/2,r.y+r.height/2])([...document.querySelectorAll('button')].find(b=>b.textContent.includes('开始')).getBoundingClientRect())" })).untrustedResult)
  await act({ action: 'click', ref: ref(data, /button "开始"/) })
  const drawn = (await raw({ action: 'screenshot' })).data
  await act({ action: 'click', x: middle[0] * drawn.width / 2400, y: middle[1] * drawn.width / 2400 })
  for (const [x, y, name] of JSON.parse((await act({ action: 'evaluate', script: 'at' })).untrustedResult)) assert.deepEqual([Math.abs(x - middle[0]) < 3, Math.abs(y - middle[1]) < 3, name], [true, true, '开始'], JSON.stringify([x, y, middle]))
  await act({ action: 'viewport' })
  assert.ok((await act({ action: 'logs' })).logs.some(l => l.includes('一条日志')))
  assert.equal((await act({ action: 'evaluate', script: 'await Promise.resolve(document.title)' })).untrustedResult, '"工作台"')
  await refused({ action: 'evaluate', script: 'throw new Error("坏了")' }, /坏了/)
  assert.equal((await raw({ action: 'screenshot', full: true })).data.height > 1500, true)
  for (const [format, ext] of [['text', 'md'], ['html', 'html'], ['pdf', 'pdf'], ['image', 'jpg']]) {
    file = await act({ action: 'export', format, name: '存档' })
    assert.equal(file.savedTo.replaceAll('\\', '/'), '网页/存档.' + ext)
  }
  assert.match(readFileSync(join(root, '网页', '存档.md'), 'utf8'), /页面底部/)
  assert.equal(readFileSync(join(root, '网页', '存档.pdf')).subarray(0, 4).toString(), '%PDF')
  await refused({ action: 'open', url: 'file:///etc/hosts' }, /HTTP/)
  await refused({ action: 'read', selector: 'x' }, /参数无效/)

  // The user takes the page, then gives it back.
  step = 'take over'
  await until("document.querySelector('.browser-control button')")
  await run("document.querySelector('.browser-control button').click()")
  await until("document.querySelector('.browser-control')?.textContent.includes('接管')", 'taken')
  await refused({ action: 'read' }, /接管/)
  await run("document.querySelector('.browser-control button').click()")
  assert.equal(seen(await act({ action: 'read', tab: first })).title, '工作台')

  step = 'finish'
  ask({ end: true })
  await until("document.querySelector('.agent-messages')?.innerText.includes('网页任务完成')", 'turn end')
  // The background tab goes with the turn and the page is the user's again.
  await until("document.querySelectorAll('.browser-tab').length===1 && !document.querySelector('.browser-control')", 'released')
  await run("document.querySelectorAll('.tool-steps button').forEach(b=>b.getAttribute('aria-expanded')==='false'&&b.click())")
  await until("document.querySelector('.browser-step')?.textContent.includes('海报.png')", 'download row')
  await shot('steps')

  // Whoever opens an address, any site will do: a link in the application, or a text that was pasted.
  step = 'any site'
  const other = site.replace('127.0.0.1', 'localhost'), open = (url) => run(`window.desktop.browser.run({kind:'open',url:${JSON.stringify(url)}}).then(()=>'',e=>e.message)`)
  const showing = (title, count) => until(`document.querySelectorAll('.browser-tab').length===${count}&&document.querySelector('.browser-tab[data-active] [role=tab]').title===${JSON.stringify(title)}`, title + ' in ' + count)
  assert.notEqual(other, site)
  assert.equal(await open(site + '/second'), '')
  await showing('第二页', 1)
  assert.equal(await open(other + '/popup'), '')
  await showing('弹出页', 2)
  assert.match(await open('file:///etc/hosts'), /有效的 HTTP/)
  await run(`(f=>{const i=f.querySelector('input');i.focus();i.value=${JSON.stringify('看看这个【页面】 ' + other + '/second 复制后打开')};f.requestSubmit()})(document.querySelector('.wb-browser form'))`)
  await showing('第二页', 2)
  console.log('PASS clicks, fields, drag, dialogs, uploads, downloads, tabs, background, sizes, logs, scripts, exports, take over and release, any site')
}
const fail = async error => { console.error('at', step, '\n', error); const w = require('electron').BrowserWindow.getAllWindows()[0]; if (process.env.BOHU_TEST_SHOT && w) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'failed.png'), (await w.capturePage()).toPNG()); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 170000)
app.on('quit', () => { server.close(); rmSync(tmp, { recursive: true, force: true }) })
app.once('browser-window-created', (_event, win) => {
  win.setBounds({ x: 0, y: 0, width: 1500, height: 940 })
  win.webContents.setBackgroundThrottling(false)
  win.webContents.on('console-message', e => { if (/Error/.test(e.message)) console.log('page:', e.message) })
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript("localStorage.setItem('agent-provider','\"codex\"');localStorage.setItem('workbench.preferences.v1',JSON.stringify({language:'zh-CN',theme:'light'}))")
      const loaded = new Promise(ok => win.webContents.once('did-finish-load', ok))
      win.webContents.reload()
      await loaded
      win.showInactive()
      await test(win)
      app.exit(0)
    } catch (error) { fail(error) }
  })
})
require('../out/main/index.js')
