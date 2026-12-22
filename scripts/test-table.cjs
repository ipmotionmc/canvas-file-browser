// npm run build && node_modules/.bin/electron scripts/test-table.cjs
// The table plugin with real mouse and keyboard input: types, editing, undo, pasting, choices, pictures, drafts, conflicts.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { isDeepStrictEqual } = require('node:util')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-table-')))
const profile = join(tmp, 'profile'), root = join(tmp, '项目 1'), film = join(root, '短片')
mkdirSync(profile)
mkdirSync(join(film, '素材'), { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
app.commandLine.appendSwitch('lang', 'zh-CN')
if (process.env.BOHU_TEST_THEME) require('electron').nativeTheme.themeSource = process.env.BOHU_TEST_THEME
process.env.PATH += ':/opt/homebrew/bin:/usr/local/bin'
for (const [i, name] of ['雪山', '湖面', '木屋', '星空'].entries())
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=640x360:c0=${['#20435e', '#5d8a78', '#8a5a3c', '#1d1b46'][i]}:c1=${['#e8eef2', '#d8c48a', '#f0c48a', '#7a6fd0'][i]}:n=2:seed=${i + 3}`, '-frames:v', '1', join(film, '素材', name + '.png')])
const table = join(film, '分镜.csv')
const shots = [['雪山倒映在湖面上，清晨的薄雾缓慢散开', '远景', 5, '素材/雪山.png', '已完成', 'true', '2026-12-01', '100%', '画面|航拍'], ['主角推开木屋的门，冷风卷起地上的雪', '中景', 6, '素材/木屋.png|素材/湖面.png', '制作中', 'false', '2026-12-03', '60%', '人物'],
  ['手套拂去望远镜上的霜', '特写', 5, '素材/没有这张.png', '未开始', 'false', '2026-12-05', '0%', '道具|人物'], ['星空延时，银河从山脊后升起', '远景', 8, '素材/星空.png', '制作中', 'true', '2026-12-08', '35%', '画面']]
const source = '镜号,画面,景别,时长,参考图,状态,审核,日期,进度,标签\r\n' + Array.from({ length: 60 }, (_, i) => [String(i + 1).padStart(2, '0'), ...shots[i % 4]].join(',')).join('\r\n') + '\r\n'
writeFileSync(table, source)
writeFileSync(join(film, '空.csv'), '')
mkdirSync(join(film, '资料'))
writeFileSync(join(film, '资料', '角色.csv'), '编号,名称,片酬,服装,定妆照\nR01,阿宁,100,红色羽绒服,../素材/木屋.png\nR02,老周,250,旧皮袄,../素材/星空.png\n')
writeFileSync(join(film, '场次.csv'), '场次,角色,天数\n第一场,资料/角色.csv#R01|资料/角色.csv#R02,2\n第二场,资料/角色.csv#R01,3\n第三场,资料/角色.csv#没有的人,1\n第四场,,4\n')
writeFileSync(join(film, '坏.csv'), 'a,b\n"没有结束,1\n')
writeFileSync(join(film, '旧.csv'), Buffer.concat([Buffer.from([0xc3, 0xfb, 0xb3, 0xc6]), Buffer.from(',n\n'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), Buffer.from(',1\n')]))
writeFileSync(join(profile, 'config.json'), JSON.stringify({ root: film }))

let step = ''
const mac = process.platform === 'darwin', command = mac ? 'meta' : 'control'
async function test(win) {
  const web = win.webContents, run = (code) => web.executeJavaScript(code)
  const until = async (work, note) => { step = note; for (let n = 0; n < 200; n++) { if (await Promise.race([work(), wait(3000)])) return; await wait(50) } throw Error('Timeout: ' + note) }
  const shot = async (name) => { if (process.env.BOHU_TEST_SHOT) { await wait(500); writeFileSync(join(process.env.BOHU_TEST_SHOT, name + '.png'), (await web.capturePage()).toPNG()) } }
  let name = ''
  const frame = async () => {
    const src = await run(`document.querySelector('.plugin-page:not([hidden]) iframe')?.src ?? ''`)
    return web.mainFrame.framesInSubtree.find((f) => src && f.url === src)
  }
  const at = async (code) => (await frame())?.executeJavaScript(code)
  const csv = (file = name) => readFileSync(join(film, file), 'utf8')
  const open = async (file) => {
    const tab = `[...document.querySelectorAll('.wb-tab [role=tab]')].find(t=>t.getAttribute('aria-label')===${JSON.stringify(file)})`, item = `document.querySelector('.directory button.directory-entry[title="${file}"]')`
    if (await run('!!' + tab)) await run(tab + '.click()')
    else { if (!await run("!!document.querySelector('.directory')")) await run("document.querySelector('.view-choice').click()"); await until(() => run('!!' + item), 'listed ' + file); await run(item + ".dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))") }
    name = file
    await until(() => run(`document.querySelector('.plugin-page:not([hidden])')?.getAttribute('aria-label').endsWith(${JSON.stringify(file)}) ?? false`), 'open ' + file)
    await until(() => at('typeof started!=="undefined" && started').catch(() => false), 'table ' + file)
  }
  // Real input: positions are measured in the page and moved by the place of its frame.
  const spot = async (selector) => {
    await at(`grid.style.scrollPadding='40px 20px 0 '+(lefts[1]+10)+'px';(${selector})?.closest('.cell,.card,.event')?.scrollIntoView({block:'nearest',inline:'nearest'})`)
    await wait(60)
    const inner = await at(`(b=>b&&[b.left+b.width/2,b.top+b.height/2])((${selector})?.getBoundingClientRect())`), outer = await run("(b=>[b.left,b.top])(document.querySelector('.plugin-page:not([hidden]) iframe').getBoundingClientRect())")
    if (!inner) console.log(await at('JSON.stringify({n:[...nodes.keys()],top:grid.scrollTop,h:grid.clientHeight,order:order.length,hidden:grid.hidden,view})'))
    assert.ok(inner, 'nothing at ' + selector)
    return { x: Math.round(inner[0] + outer[0]), y: Math.round(inner[1] + outer[1]) }
  }
  // Only the debugging protocol routes input into a frame that lives in another process.
  web.debugger.attach('1.3')
  const send = (method, params) => web.debugger.sendCommand('Input.' + method, params)
  // Someone working in another window must not take the focus away from a page under test.
  const focused = { enabled: true }
  web.debugger.on('message', (_e, method, { sessionId }) => { if (method === 'Target.attachedToTarget') void web.debugger.sendCommand('Emulation.setFocusEmulationEnabled', focused, sessionId).catch(() => {}) })
  await web.debugger.sendCommand('Emulation.setFocusEmulationEnabled', focused)
  await web.debugger.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true })
  const bits = (modifiers) => modifiers.reduce((n, m) => n | { alt: 1, control: 2, meta: 4, shift: 8 }[m], 0)
  const mouse = async (selector, { clicks = 1, modifiers = [], button = 'left' } = {}) => {
    const p = { ...await spot(selector), modifiers: bits(modifiers) }
    await send('dispatchMouseEvent', { type: 'mouseMoved', ...p })
    for (let n = 1; n <= clicks; n++) for (const type of ['mousePressed', 'mouseReleased']) await send('dispatchMouseEvent', { type, ...p, button, buttons: type === 'mousePressed' ? 1 : 0, clickCount: n })
    await wait(80)
  }
  const drag = async (a, b) => {
    await spot(a); await spot(b)
    const p = await spot(a), q = await spot(b)
    await send('dispatchMouseEvent', { type: 'mousePressed', ...p, button: 'left', buttons: 1, clickCount: 1 })
    for (const n of [.4, .8, 1]) await send('dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(p.x + (q.x - p.x) * n), y: Math.round(p.y + (q.y - p.y) * n), button: 'left', buttons: 1 })
    await wait(60)
    await send('dispatchMouseEvent', { type: 'mouseReleased', ...q, button: 'left', clickCount: 1 })
    await wait(80)
  }
  const codes = { Enter: 13, Escape: 27, Tab: 9, Delete: 46, z: 90 }
  const press = async (key, modifiers = []) => {
    const event = { key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: codes[key], modifiers: bits(modifiers) }
    await send('dispatchKeyEvent', { type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', ...event, ...(key === 'Enter' && { text: '\r' }) })
    await send('dispatchKeyEvent', { type: 'keyUp', ...event })
    await wait(60)
  }
  const type = async (text) => { for (const c of text) await send('dispatchKeyEvent', { type: 'char', text: c }); await wait(80) }
  const cell = (r, field) => `nodes.get(${r})?.querySelector('.cell[data-c="'+cols.findIndex(c=>c.name===${JSON.stringify(field)})+'"]')`
  const value = (r, field) => at(`rows[${r}][columns.findIndex(c=>c.name===${JSON.stringify(field)})]`)
  // Input reaches the page in its own time.
  const same = async (code, expected) => { const read = typeof code === 'string' ? () => at(code) : code; for (let n = 0; n < 40; n++) { if (isDeepStrictEqual(await read(), expected)) return; await wait(50) } assert.deepEqual(await read(), expected, String(code)) }
  const settled = () => until(() => at('doc===saved && !saving'), 'saved')
  const paste = (text) => at(`(d=>{d.setData('text/plain',${JSON.stringify(text)});keys.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))})(new DataTransfer())`)

  await until(() => run("!!document.querySelector('.view-choice') && !!document.querySelector('#stage')"), 'workbench')
  const { Menu } = require('electron')
  Menu.prototype.popup = function ({ callback }) { this.items.find((i) => /^(List|列表)/.test(i.label))?.click(); callback?.() }
  await run("document.querySelector('.view-choice').click()")
  await open('分镜.csv')

  // Types come from the content alone, nothing is written and no second file appears.
  await same('Object.fromEntries(columns.map(c=>[c.name,c.type]))', { 镜号: 'text', 画面: 'text', 景别: 'singleSelect', 时长: 'number', 参考图: 'attachment', 状态: 'singleSelect', 审核: 'checkbox', 日期: 'date', 进度: 'percent', 标签: 'multiSelect' })
  await until(() => at("[...document.querySelectorAll('.shot img')].filter(i=>i.complete&&i.naturalWidth>0).length>=4"), 'pictures in cells')
  await until(() => at("!!document.querySelector('.shot[data-lost],.shot[data-file]')"), 'a missing picture is named')
  assert.ok(await at("document.querySelectorAll('.row').length<30"), 'only visible rows exist')
  assert.equal(await run("!!document.querySelector('.plugin-page:not([hidden]) > header')"), false)
  assert.equal(csv(), source)
  await shot('table')

  // Typing starts an edit without entering a mode. The rest of the file keeps its bytes.
  await mouse(cell(1, '画面'))
  await type('new text')
  await same("keys.dataset.open===''", true)
  await shot('editing')
  await press('Enter')
  await same(() => value(1, '画面'), 'new text')
  await same('[at.r,cols[at.c].name]', [2, '画面'])
  await settled()
  assert.equal(csv(), source.replace(shots[1][0], 'new text'))
  await until(() => run("!document.querySelector('.tab-dirty')"), 'no longer marked')
  await press('z', [command])
  await settled()
  assert.equal(csv(), source)
  await press('z', [command, 'shift'])
  await settled()
  assert.match(csv(), /new text/)

  // Double click keeps the old value, Escape drops the change, leaving saves it.
  await mouse(cell(0, '画面'), { clicks: 2 })
  await type('!')
  await press('Escape')
  await same(() => value(0, '画面'), shots[0][0])
  await mouse(cell(0, '画面'), { clicks: 2 })
  await type('?')
  await mouse(cell(2, '画面'))
  await same(() => value(0, '画面'), shots[0][0] + '?')

  // An input method composes right in the cell.
  await send('imeSetComposition', { text: 'shu', selectionStart: 3, selectionEnd: 3 })
  await same("keys.dataset.open===''", true)
  await send('imeSetComposition', { text: 'shu ru', selectionStart: 6, selectionEnd: 6 })
  await send('insertText', { text: '输入法' })
  await press('Enter')
  await same(() => value(2, '画面'), '输入法')

  // Choices: type to filter, create one, pick several.
  await mouse(cell(0, '状态'))
  await type('待')
  await press('Enter')
  await same(() => value(0, '状态'), '待')
  await mouse(cell(1, '标签'), { clicks: 2 })
  await shot('choices')
  await mouse("[...document.querySelectorAll('.pop button')].find(b=>b.innerText.includes('航拍'))")
  await mouse("[...document.querySelectorAll('.pop button')].find(b=>b.innerText.includes('道具'))")
  await same(() => value(1, '标签'), '人物|航拍|道具')
  await press('Escape')
  await same("!!document.querySelector('.pop')", false)
  await mouse(cell(1, '审核') + "?.querySelector('.tick')")
  await same(() => value(1, '审核'), 'true')

  // A picture from anywhere in the project.
  await mouse(cell(2, '参考图'))
  await press('Enter')
  await until(() => at("document.querySelectorAll('.media button').length===4"), 'project pictures')
  await until(() => at("[...document.querySelectorAll('.media img')].every(i=>i.naturalWidth>0)"), 'their pictures')
  await shot('pictures')
  await mouse("[...document.querySelectorAll('.media button')].find(b=>b.title.endsWith('星空.png'))")
  await press('Escape')
  await same(() => value(2, '参考图'), '素材/没有这张.png|素材/星空.png')
  await mouse(cell(0, '参考图') + "?.querySelector('.shot')")
  await until(() => at("document.querySelector('.view img')?.naturalWidth===640"), 'full picture')
  await press('Escape')
  await same("!!document.querySelector('.view')", false)

  // Ranges copy and paste. What does not fit gets new rows.
  await drag(cell(0, '景别'), cell(1, '时长'))
  await same('Object.values(box())', [0, 1, 2, 3])
  await same('copied().split("\\n").length', 2)
  assert.match(await at("document.getElementById('foot').innerText"), /计数|Count/)
  await shot('range')
  await at('go(rows.length-1,1)')
  await paste('甲\t近景\n乙\t远景\n丙\t全景\n')
  assert.deepEqual([await at('rows.length'), await value(59, '画面'), await value(61, '画面')], [62, '甲', '丙'])
  await press('z', [command])
  await same('rows.length', 60)
  await settled()

  // Filter, sort and search change the view, never the file.
  const kept = csv()
  await at("view.filters=[{column:keyOf(columns[5]),test:'is',value:'制作中'}];applyView()")
  await same('order.length', 30)
  await at("view.sorts=[{column:keyOf(columns[3]),down:true}];applyView()")
  await same('rows[order[0]][3]', '8')
  await mouse("document.querySelector('[data-tool=filter]')")
  await shot('filter')
  await press('Escape')
  await at('view.filters=[];view.sorts=[];applyView()')
  await mouse("document.querySelector('#search')")
  await type('望远')
  await same('order.length', 15 - 1)
  await same("document.activeElement===document.querySelector('#search')", true)
  await at("clearFind();sift()")
  assert.equal(csv(), kept)

  // The header itself: hover shows its tools, one click sorts, the next reverses, the third returns to the file.
  const field = (name) => `head.querySelector('.field[data-c="'+cols.findIndex(c=>c.name===${JSON.stringify(name)})+'"]')`
  const tool = (name, label) => `${field(name)}.querySelector('[data-header=${label}]')`
  const hover = async (name) => { await at(`grid.scrollTop=0;grid.scrollLeft=0;${field(name)}.scrollIntoView({inline:'nearest',block:'nearest'})`); await wait(60); await send('dispatchMouseEvent', { type: 'mouseMoved', ...await spot(`${field(name)}.querySelector('span')`) }); await wait(60) }
  const head = async (name, label) => { await hover(name); await mouse(tool(name, label)) }
  await settled()
  assert.equal(await run("!!document.querySelector('.tab-dirty')"), false)
  await head('时长', '排序')
  await same('[rows[order[0]][3], rows[order.at(-1)][3]]', ['5', '8'])
  await head('时长', '排序')
  await same('rows[order[0]][3]', '8')
  await hover('时长'); await shot('sorted')
  await head('时长', '排序')
  await same('order.every((r,i)=>r===i)', true)
  await head('状态', '筛选')
  assert.match(await at("document.querySelector('.pop').innerText"), /制作中\s*30/)
  await mouse("[...document.querySelectorAll('.values label')][0]")
  await same('order.length', 0)
  await mouse("[...document.querySelectorAll('.values label')].find(l=>l.innerText.includes('未开始'))")
  await same('order.length', 15)
  await shot('values')
  await press('Escape')
  await same("document.querySelector('[data-tool=filter] .n').textContent", '1')
  await mouse("document.querySelector('[data-tool=filter]')")
  assert.match(await at("document.querySelector('.pop').innerText"), /是其中之一 · 1/)
  await mouse("[...document.querySelectorAll('.pop button')].find(b=>b.innerText==='清除')")
  await press('Escape')
  await same('order.length', 60)

  // Bands by value, folding, and a record made inside one.
  await at("view.group=keyOf(columns[5]);applyView()")
  await same('bands.map(b=>b.count).sort((a,b)=>a-b)', [1, 14, 15, 30])
  await shot('grouped')
  await mouse("document.querySelector('.band button')")
  await same('order.length', 60 - await at('bands[0].count'))
  await same('tops[0]', 80)
  await mouse(cell(await at('order[2]'), '画面'))
  await same('at.r', 2)
  await at('view.group=undefined;view.folded=[];applyView()')

  // Dragging a field moves it here and leaves the file alone. A click selects all of it.
  await hover('景别')
  const grip = await spot(`${field('景别')}.querySelector('svg')`), over = await spot(field('画面'))
  await send('dispatchMouseEvent', { type: 'mousePressed', ...grip, button: 'left', buttons: 1, clickCount: 1 })
  for (const n of [.3, .7, 1]) await send('dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(grip.x + (over.x - 40 - grip.x) * n), y: grip.y + 4, button: 'left', buttons: 1 })
  await shot('dragging')
  await send('dispatchMouseEvent', { type: 'mouseReleased', x: over.x - 40, y: grip.y, button: 'left', clickCount: 1 })
  await same('cols.slice(0,3).map(c=>c.name)', ['镜号', '景别', '画面'])
  await hover('画面')
  await mouse(`${field('画面')}.querySelector('span')`)
  await same('Object.values(box())', [0, 59, 2, 2])
  await at('view.order=[];view.frozen=2;applyView();grid.scrollLeft=300')
  await wait(100)
  assert.ok(await at('pinned<=2 && lefts[pinned]<=innerWidth*.56'), 'frozen fields leave room')
  await at('view.frozen=1;applyView()')
  assert.equal(csv(), kept)

  // Records and fields.
  await mouse("document.querySelector('[data-tool=plus]')")
  await same('rows.length', 61)
  await type('x')
  await press('Enter')
  await settled()
  assert.match(csv(), /\r\n[^\r\n]*x[^\r\n]*\r\n$/)
  await at('removeRows([60])')
  await mouse("head.querySelector('.field')")
  await mouse("head.querySelector('.field [data-header=字段菜单]')")
  await shot('field')
  await press('Escape')
  await at("reshape(Csv.renameColumn(doc,1,'画面内容'),[keyOf(columns[1]),'画面内容\\n0'])")
  await settled()
  assert.match(csv(), /^镜号,画面内容,景别/)
  await at('grid.scrollTop=0')
  await wait(100)

  // One record with every field.
  await at('record=1;panel()')
  await until(() => at("[...document.querySelectorAll('.record img')].every(i=>i.naturalWidth>0)"), 'record pictures')
  await shot('record')
  await at('record=null;panel()')

  // Drafts from rows land beside the table and point back at them. Nothing is submitted.
  await at('check(0,true);check(1,true)')
  await mouse("document.querySelector('#dock label input')")
  await shot('checked')
  await mouse("[...document.querySelectorAll('#dock button')].find(b=>/生图|Image/.test(b.innerText))")
  await until(async () => readdirSync(film).filter((n) => /seed/i.test(n)).length === 2, 'two drafts')
  await until(() => at('made.size===2'), 'records of what was made')
  await until(() => at("document.querySelectorAll('.row .made button').length===2"), 'shown in the row')
  await at('grid.scrollLeft=9999')
  await shot('made')
  // Other views of the same records. Each keeps its own settings, and all of them edit the same file.
  const card = (row) => `document.querySelector('.card[data-row="${row}"]')`, lane = (name) => `document.querySelector('.lane[data-lane="${name}"]')`
  const add = async (label) => { await mouse("document.querySelector('#another')"); await mouse(`[...document.querySelectorAll('.pop button')].find(b=>b.innerText==='${label}')`) }
  const move = async (a, b) => {
    const p = await spot(a), q = await spot(b)
    await send('dispatchMouseEvent', { type: 'mousePressed', ...p, button: 'left', buttons: 1, clickCount: 1 })
    for (const n of [.2, .6, 1]) await send('dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(p.x + (q.x - p.x) * n), y: Math.round(p.y + (q.y - p.y) * n), button: 'left', buttons: 1 })
    await wait(60)
    if (move.shot) { await shot(move.shot); move.shot = '' }
    await send('dispatchMouseEvent', { type: 'mouseReleased', ...q, button: 'left', clickCount: 1 })
    await wait(80)
  }
  await run(`document.querySelector('button[aria-label="收起 Agent 对话"]')?.click()`)
  await wait(300)
  await add('看板')
  await same("[view.kind,document.querySelectorAll('#views button').length,laneColumn().name]", ['board', 2, '状态'])
  await until(() => at("[...document.querySelectorAll('.lane .cover img')].filter(i=>i.naturalWidth>0).length>=3"), 'covers')
  assert.ok(await at("document.querySelectorAll('.lane .card').length<=60"), 'lanes load in parts')
  await shot('board')
  await mouse(`${card(1)}.querySelector('h6')`)
  await same('record', 1)
  await press('Escape')
  await same('record', null)
  move.shot = 'board-drag'
  await move(`${card(1)}.querySelector('h6')`, `${lane('待')}.querySelector('header')`)
  await same(() => value(1, '状态'), '待')
  await same(`!!${lane('待')}.querySelector('[data-row="1"]')`, true)
  await same('record', null)
  await press('z', [command])
  await same(() => value(1, '状态'), '制作中')
  await at(`${card(2)}.querySelector('.check').click()`)
  await at(`${card(6)}.querySelector('.check').click()`)
  await move(`${card(2)}.querySelector('h6')`, `${lane('待')}.querySelector('header')`)
  await same('[rows[2][5],rows[6][5]]', ['待', '待'])
  await press('z', [command])
  await press('Escape')
  await same('[rows[2][5],rows[6][5],checked.size]', ['未开始', '未开始', 0])
  const lanes = await at("[...document.querySelectorAll('.lane[data-lane]')].map(l=>l.dataset.lane)")
  await move(`${lane(lanes[1])}.querySelector('header small')`, `${lane(lanes[0])}.querySelector('header .tag')`)
  await same("[...document.querySelectorAll('.lane[data-lane]')].slice(0,2).map(l=>l.dataset.lane)", [lanes[1], lanes[0]])
  await mouse(`${lane('待')}.querySelector('[aria-label=添加记录]')`)
  await same('[rows.length,rows[60][5],record]', [61, '待', 60])
  await at('record=null;panel()')
  await press('z', [command])
  await same('rows.length', 60)

  await add('画廊')
  await same('[view.kind,order.length]', ['gallery', 60])
  await until(() => at("[...document.querySelectorAll('.gallery .cover img')].filter(i=>i.naturalWidth>0).length>=4"), 'gallery pictures')
  await shot('gallery')
  await at("view.filters=[{column:keyOf(columns[5]),test:'is',value:'制作中'}];applyView()")
  await same("document.querySelectorAll('.card').length", 30)

  await add('日历')
  await same("[view.kind,document.querySelector('.calendar strong').textContent,document.querySelectorAll('.day').length]", ['calendar', '2026年12月', 35])
  await shot('calendar')
  await mouse("document.querySelector('.day[data-day=\"2026-12-05\"] .rest')")
  await same("document.querySelectorAll('.pop .event').length", 15)
  await press('Escape')
  await move("document.querySelector('.day[data-day=\"2026-12-08\"] .event')", "document.querySelector('.day[data-day=\"2026-12-22\"]')")
  await same(() => value(3, '日期'), '2026-12-22')
  await press('z', [command])
  await same(() => value(3, '日期'), '2026-12-08')

  // Back in the table nothing of that is left, and a view can be renamed, copied and removed.
  await mouse("document.querySelectorAll('#views button')[0]")
  await same('[view.kind,view.filters.length,order.length]', ['grid', 0, 60])
  await mouse("document.querySelectorAll('#views button')[2]")
  await same('order.length', 30)
  await mouse("document.querySelectorAll('#views button')[2]")
  await shot('view-menu')
  await mouse("[...document.querySelectorAll('.pop button')].find(b=>b.innerText==='创建副本')")
  await same('book.list.map(v=>v.name)', ['表格', '看板', '画廊', '画廊 2', '日历'])
  await mouse("document.querySelectorAll('#views button')[3]")
  await mouse("[...document.querySelectorAll('.pop button')].find(b=>b.innerText==='删除视图')")
  await mouse("[...document.querySelectorAll('.pop button')].find(b=>b.innerText==='再点一次删除')")
  await same('book.list.length', 4)
  await move("document.querySelectorAll('#views button')[3].querySelector('span')", "document.querySelectorAll('#views button')[0]")
  await same('book.list.map(v=>v.kind)', ['calendar', 'grid', 'board', 'gallery'])
  await at("show(book.list.find(v=>v.kind==='board').id)")

  // From a draft back to its row, even when a filter hides it.
  await at("view.filters=[{column:keyOf(columns[0]),test:'is',value:'09'}];applyView()")
  const seed = readdirSync(film).filter((n) => /seed/i.test(n)).sort()[1], item = `document.querySelector('.directory button.directory-entry[title="${seed}"]')`
  await run("document.querySelector('.view-choice').click()")
  await until(() => run('!!' + item), 'the draft in the list')
  await run(item + ".dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
  await until(() => run("!!document.querySelector('button[aria-label=回到表格]')"), 'link back')
  await run("document.querySelector('button[aria-label=回到表格]').click()")
  await until(() => at('isGrid() && view.filters.length===0 && order[at.r]===1').catch(() => false), 'its row')
  await same("!!document.querySelector('.row[data-flash]')", true)
  await at('grid.scrollLeft=0')
  await mouse(cell(3, '画面内容'), { modifiers: [command] })
  await mouse(cell(0, '参考图'), { modifiers: [command] })
  await same('picks.length', 2)
  await shot('picked')
  await mouse("[...document.querySelectorAll('#dock button')].find(b=>/生视频|Video/.test(b.innerText))")
  await until(() => run("!!document.querySelector('.seed-composer')"), 'composer')
  await wait(400)
  const front = await run("(()=>{const b=document.querySelector('.seed-composer').getBoundingClientRect();return !!document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)?.closest('.seed-composer')})()")
  assert.ok(front, 'the composer is in front of the table')
  assert.match(await run("document.querySelector('.seed-composer').innerText + [...document.querySelectorAll('.seed-composer textarea')].map(t=>t.value)"), /星空延时/)
  await shot('composer')
  await run("document.querySelector('.seed-composer .seed-cancel')?.click()")
  await until(() => run("!document.querySelector('.seed-composer')"), 'composer closed')
  await at('picks=[];marks()')

  // Someone else changes another cell while this side is editing: both survive. The same cell: the user decides.
  await at('clearTimeout(timer);edit([{row:3,column:1,value:"这边"}]);clearTimeout(timer)')
  writeFileSync(table, csv().replace(/04,[^,]*,远景,8/, (l) => l.replace(',8', ',9')))
  await at('void flush().catch(()=>{})')
  await settled()
  assert.match(csv(), /04,这边,远景,9/)
  await at('edit([{row:3,column:1,value:"这边二"}]);clearTimeout(timer)')
  writeFileSync(table, csv().replace('这边', '那边'))
  await at('flush().catch(()=>{})')
  await until(() => at("!document.getElementById('note').hidden"), 'conflict')
  assert.match(csv(), /那边/)
  await mouse("[...document.querySelectorAll('#note button')].at(-1)")
  await until(async () => await value(3, '画面内容') === '那边', 'latest content')
  // An outside change shows up by itself.
  await wait(600)
  writeFileSync(table, csv().replace('那边', '外部'))
  await until(async () => await value(3, '画面内容') === '外部', 'outside change')

  // Views survive reopening, on this computer only.
  await at("view.hidden=[keyOf(columns[7])];applyView()")
  await wait(500)
  assert.equal(existsSync(table + '.schema.json'), false)
  assert.deepEqual(Object.values(JSON.parse(readFileSync(join(profile, 'plugin-data', 'table', 'storage.json'), 'utf8')).views).find((v) => v.path === '分镜.csv' && v.headers.includes('画面内容')).view.list.map((v) => v.kind), ['calendar', 'grid', 'board', 'gallery'])

  assert.equal(await run("document.querySelector('.plugin-page:not([hidden]) .plugin-errors pre')?.textContent ?? ''"), '')
  // A field that refers to records of another file. The cells say which file, so nothing else is needed.
  await open('场次.csv')
  const scenes = csv(), cast = () => readFileSync(join(film, '资料', '角色.csv'), 'utf8')
  await same("columns.map(c=>[c.name,c.type,c.file??''])", [['场次', 'text', ''], ['角色', 'link', '资料/角色.csv'], ['天数', 'number', '']])
  await until(() => at("[...document.querySelectorAll('.cell .link')].map(l=>l.innerText.trim()).join()==='阿宁,老周,阿宁,没有的人'"), 'names of the linked records')
  await same("document.querySelectorAll('.cell .link[data-lost]').length", 1)
  await mouse("document.querySelector('.cell .link')")
  await until(() => at("/红色羽绒服/.test(document.querySelector('.pop')?.innerText) && document.querySelector('.pop img')?.naturalWidth>0"), 'the linked record')
  await shot('link-preview')
  await press('Escape')
  await mouse(cell(3, '角色'))
  await press('Enter')
  await until(() => at("document.querySelectorAll('.pop .values button').length===2"), 'records to choose from')
  await type('老')
  await press('Enter')
  await same(() => value(3, '角色'), '资料/角色.csv#R02')
  // Someone new is added to the other file with the next number.
  await send('insertText', { text: '小满' })
  await until(() => at("/新建「小满」/.test(document.querySelector('.pop').innerText)"), 'offer to add')
  await shot('link-choose')
  await press('Enter')
  await same(() => value(3, '角色'), '资料/角色.csv#R02|资料/角色.csv#R03')
  assert.match(cast(), /\nR03,小满,,,\n$/)
  await press('Escape')
  await settled()
  assert.equal(csv(), scenes.replace('第四场,,4', '第四场,资料/角色.csv#R02|资料/角色.csv#R03,4'))

  // Formulas read through the link, stay out of the file and follow every change.
  const formula = async (name, text) => {
    await mouse("head.querySelector('.plus')")
    await send('insertText', { text: name })
    await mouse("[...document.querySelectorAll('.pop .kinds button')].find(b=>b.innerText==='公式')")
    await mouse("[...document.querySelectorAll('.pop .end button')].at(-1)")
    await until(() => at("!!document.querySelector('.pop.formula')"), 'formula editor')
    await send('insertText', { text })
  }
  const column = (name) => at(`rows.map(r=>r[columns.find(c=>c.name===${JSON.stringify(name)}).index])`)
  await formula('费用', 'SUM({角色.片酬}) * {天')
  await press('Tab')
  await until(() => at("/第 \\d+ 条：/.test(document.querySelector('.pop .result').textContent)"), 'result while typing')
  await shot('formula')
  await press('Enter')
  await same("columns.at(-1).formula.text", 'SUM({角色.片酬}) * {天数}')
  await same(() => column('费用'), ['700', '300', '0', '1000'])
  await same('columns.at(-1).type', 'number')
  await formula('服装', '{角色.服装}')
  await press('Enter')
  await same(() => column('服装'), ['红色羽绒服|旧皮袄', '红色羽绒服', '', '旧皮袄'])
  await formula('定妆', '{角色.定妆照}')
  await press('Enter')
  await same('columns.at(-1).type', 'attachment')
  await until(() => at("[...document.querySelectorAll('.cell .shot img')].filter(i=>i.naturalWidth>0).length===4"), 'pictures from the other table')
  await formula('错误', '1 / {费用}')
  await press('Enter')
  await same(() => column('错误'), ['0.001429', '0.003333', '#DIV/0!', '0.001'])
  await shot('formulas')
  await mouse(cell(0, '天数'))
  await type('5')
  await press('Enter')
  await same(() => column('费用'), ['1750', '300', '0', '1000'])
  await at("view.sorts=[{column:keyOf(columns.find(c=>c.name==='费用')),down:true}];applyView()")
  await same('order', [0, 3, 1, 2])
  await at('view.sorts=[];applyView()')
  writeFileSync(join(film, '资料', '角色.csv'), cast().replace('阿宁,100', '阿宁,200'))
  await until(async () => (await column('费用'))[1] === '600', 'a change in the other file')
  await at("reshape(Csv.renameColumn(doc,2,'工作日'),[keyOf(columns[2]),'工作日\\n0'])")
  await same("columns.find(c=>c.name==='费用').formula.text", 'SUM({角色.片酬}) * {工作日}')
  await settled()
  assert.doesNotMatch(csv(), /费用|1750|旧皮袄/)
  await at("check(0,true)")
  await mouse("[...document.querySelectorAll('#dock button')].find(b=>/生图/.test(b.innerText))")
  await until(() => run("!!document.querySelector('.seed-composer')"), 'composer with linked pictures')
  await wait(400)
  assert.match(await run("document.querySelector('.seed-composer').innerText"), /阿宁、老周[\s\S]*木屋\.png[\s\S]*星空\.png/)
  await run("document.querySelector('.seed-composer .seed-cancel')?.click()")
  await until(() => run("!document.querySelector('.seed-composer')"), 'composer closed again')
  await at('checked.clear();marks()')

  // From the other side: open the record, and count what refers to it.
  await mouse("document.querySelector('.cell .link')")
  await until(() => at("!!document.querySelector('.pop h3')"), 'preview again')
  await mouse("[...document.querySelectorAll('.pop button')].find(b=>b.innerText==='打开原表')")
  name = '角色.csv'
  await until(() => run("document.querySelector('.plugin-page:not([hidden])')?.getAttribute('aria-label').endsWith('角色.csv')"), 'the other table')
  await until(() => at('started && !!document.querySelector(".row[data-flash]") && order[at.r]===0').catch(() => false), 'its record')
  await formula('场次数', 'COUNT(LINKED("../场次.csv"))')
  await press('Enter')
  await same(() => column('场次数'), ['2', '2', '1'])
  await formula('工作天数', 'SUM(LINKED("../场次.csv", "工作日"))')
  await press('Enter')
  await same(() => column('工作天数'), ['8', '9', '4'])

  await open('空.csv')
  await mouse("document.querySelector('#empty button')")
  await until(async () => csv().split('\n').length === 5, 'a new table')
  await open('坏.csv')
  assert.match(await at("document.getElementById('empty').innerText"), /引号/)
  await open('旧.csv')
  await same('columns.map(c=>c.name)', ['名称', 'n'])
  await same('locked()', true)
  await mouse("document.querySelector('#note button')")
  await until(async () => csv().includes('名称') && csv().includes('中文'), 'converted')

  await open('分镜.csv')
  if (process.env.BOHU_TEST_SHOT) {
    win.setSize(1512, 940)
    await run("document.querySelector('button[aria-label=\"收起 Agent 对话\"]')?.click()")
    await at('grid.scrollLeft=0')
    await wait(400)
    await shot('wide')
    win.setSize(760, 700); await shot('narrow')
  }
  console.log('PASS types, direct editing, undo, choices, pictures, ranges, filters, records, drafts, conflicts, encodings')
}
const fail = async (error) => { console.error(step, error); const w = require('electron').BrowserWindow.getAllWindows()[0]; console.error(await w?.webContents.executeJavaScript("document.querySelector('.plugin-errors pre')?.textContent")); if (process.env.BOHU_TEST_SHOT && w) writeFileSync(join(process.env.BOHU_TEST_SHOT, 'failed.png'), (await w.webContents.capturePage()).toPNG()); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 150000)
app.on('quit', () => rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.setBounds({ x: 0, y: 0, width: 1600, height: 950 })
  win.webContents.setBackgroundThrottling(false)
  win.webContents.on('console-message', (e) => { if (/Error/.test(e.message)) console.log('page:', e.message) })
  win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail))
})
// A packed build can be tested the same way.
require(process.env.BOHU_PAYLOAD || '../out/main/index.js')
