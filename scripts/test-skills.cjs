// npm run build && node_modules/.bin/electron scripts/test-skills.cjs
// Skills in folders, in the real client. A stand-in for Claude Code writes down what it was given.
const electron = require('electron'), { app, dialog, nativeTheme, shell } = electron
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'bohu-skills-')))
const profile = join(tmp, 'profile'), root = join(tmp, '灯塔'), own = join(profile, 'skills'), shared = join(root, '.bohu/skills'), log = join(tmp, 'log.jsonl')
const doc = (name, title, body) => `---\nname: ${name}\ndescription: ${title}的说明\nmetadata:\n  display-name: ${title}\n---\n\n${body}\n`
const put = (dir, files) => { for (const [path, text] of Object.entries(files)) { fs.mkdirSync(join(dir, path, '..'), { recursive: true }); fs.writeFileSync(join(dir, path), text) } }
fs.mkdirSync(profile); fs.mkdirSync(root); fs.writeFileSync(log, '')
put(join(shared, 'house-style'), { 'SKILL.md': doc('house-style', '本片风格', '按 references/look.md 的色调写。'), 'references/look.md': '冷色', 'scripts/check.py': 'print(1)' })
put(join(tmp, 'pack/map-video'), { 'SKILL.md': doc('map-video', '沙盘视频', '运行 scripts/run.py。'), 'scripts/run.py': 'print(1)' })
app.setPath('userData', profile); app.setPath('sessionData', profile)
app.commandLine.appendSwitch('lang', 'zh-CN'); app.dock?.hide()
fs.writeFileSync(join(profile, 'config.json'), JSON.stringify({ root }))
process.env.PATH = tmp + delimiter + process.env.PATH
fs.writeFileSync(join(tmp, 'codex'), '#!/bin/sh\n[ "$1" = --version ] && echo "codex-cli 99.0.0" && exit 0\nexit 1\n', { mode: 0o700 })
fs.writeFileSync(join(tmp, 'claude'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('99.0.0 (test)'); process.exit(0) }
const send = data => console.log(JSON.stringify(data))
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
 const data = JSON.parse(line)
 if (data.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: data.request_id, response: data.request.subtype === 'initialize' ? { models: [], commands: [], agents: [], account: {} } : {} } })
 if (data.type !== 'user') return
 const said = JSON.stringify(data.message.content), session_id = 'dcbbbf5b-4b1f-41a8-8c22-5c0e20e3c3f0'
 if (!said.includes('用户：')) require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ said, args: process.argv }) + '\\n')
 send({ type: 'system', subtype: 'init', session_id, model: 'claude-opus-9' })
 send({ type: 'assistant', session_id, message: { id: 'a' + Date.now(), content: [{ type: 'text', text: '好了' }] } })
 send({ type: 'result', session_id, subtype: 'success', is_error: false, result: '好了', queued_turn_count: 0 })
})
`, { mode: 0o700 })
const trashed = [], shown = []
shell.trashItem = async path => { trashed.push(path); fs.rmSync(path, { recursive: true }) }
shell.showItemInFolder = path => { shown.push(path) }
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [join(tmp, 'pack')] })
nativeTheme.themeSource = 'light'
let step = ''
async function test(win) {
  const web = win.webContents, run = code => web.executeJavaScript(code)
  const until = async (code, note = code) => { step = note; for (let n = 0; n < 200; n++) { if (await run('!!(' + code + ')')) return; await wait(40) } throw Error('Timeout: ' + note + ' ' + (await run("document.querySelector('.skill-page')?.innerText ?? ''")).slice(0, 400)) }
  const shot = async name => { if (process.env.BOHU_TEST_SHOT) { await wait(350); fs.writeFileSync(join(process.env.BOHU_TEST_SHOT, 'skill-' + name + '.png'), (await web.capturePage()).toPNG()) } }
  const button = (text, scope = '.skill-page') => `[...document.querySelectorAll('${scope} button')].find(b=>b.innerText.trim()===${JSON.stringify(text)})`
  const card = title => `[...document.querySelectorAll('.skill-card')].find(c=>c.querySelector('strong').innerText===${JSON.stringify(title)})`
  const press = async (code, note) => { await until(code, note); await run(code + '.click()') }
  const type = (selector, text) => run(`(e=>{e.focus();Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}))})(document.querySelector(${JSON.stringify(selector)}))`)
  const key = name => run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${name}',bubbles:true,cancelable:true}));0`)
  const open = async () => { await press(button('技能中心', '.wb-sidebar'), 'skills'); await until("document.querySelector('.skill-grid')", 'the page') }
  const open2 = () => press(button('技能中心', '.wb-sidebar'), 'skills')
  const last = () => JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n').at(-1))
  const sent = () => fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).length
  const send = async text => { const before = sent(); await type('#agent-prompt', text); await until("!document.querySelector('.agent-send[type=submit]').disabled", 'ready'); await run("document.querySelector('.agent-send[type=submit]').click()"); for (let n = 0; n < 200 && sent() === before; n++) await wait(40); assert.equal(sent(), before + 1); await until("!document.querySelector('.agent-send.stop')", 'answered') }
  await run("window.addEventListener('blur',e=>e.stopImmediatePropagation(),true)")
  await until("document.querySelector('.project-line')", 'workbench')

  // What an earlier version kept in the interface is in a folder now.
  await open()
  await until(card('旧技能'), 'moved'); await until(card('本片风格'), 'the project\'s')
  assert.equal(await run("localStorage.getItem('workbench.personal-skills.v1')"), null); assert.ok(await run("localStorage.getItem('workbench.personal-skills.v1.moved')"))
  const [moved] = fs.readdirSync(own); assert.match(fs.readFileSync(join(own, moved, 'SKILL.md'), 'utf8'), /display-name: 旧技能[^]*先读后写/)
  assert.equal(await run("document.querySelectorAll('.skill-grid')[0].querySelectorAll('.skill-card').length"), 2)
  assert.equal(await run("document.querySelector('.skill-section').innerText"), '可以安装'); await shot('center')
  assert.deepEqual(fs.readdirSync(own).length, 1, 'nothing is installed by itself')

  // A folder that appears is there at once, and so is what changes in it. One that is wrong says why.
  put(join(own, 'hook'), { 'SKILL.md': doc('hook', '开头三秒', '第一版') }); await until(card('开头三秒'), 'found')
  await press(card('开头三秒')); await until("document.querySelector('.skill-page pre')?.innerText==='第一版'", 'its text')
  fs.writeFileSync(join(own, 'hook/SKILL.md'), doc('hook', '开头三秒', '第二版')); await until("document.querySelector('.skill-page pre')?.innerText==='第二版'", 'the change')
  fs.writeFileSync(join(own, 'hook/SKILL.md'), 'x'); await until("/文件头/.test(document.querySelector('.skill-page [role=alert]')?.innerText)", 'the problem')
  fs.writeFileSync(join(own, 'hook/SKILL.md'), doc('hook', '开头三秒', '第三版')); await until("document.querySelector('.skill-page pre')?.innerText==='第三版'", 'right again')
  await press(button('编辑')); await type('.skill-page textarea', '第四版'); await shot('edit'); await press(button('保存技能')); await until(card('开头三秒'), 'saved')
  assert.match(fs.readFileSync(join(own, 'hook/SKILL.md'), 'utf8'), /^---\nname: hook\n[^]*第四版\n$/)
  await press(card('开头三秒')); await press(button('打开文件夹')); await wait(100); assert.deepEqual(shown, [join(own, 'hook/SKILL.md')])
  await press(button('删除')); await press(button('确认删除')); await until("document.querySelector('.skill-grid')&&!" + card('开头三秒'), 'gone'); assert.deepEqual(trashed, [join(own, 'hook')])

  // A whole folder comes in with its scripts.
  await press(button('导入')); await press("document.querySelector('.canvas-menu [data-command=directory]')", 'import a folder')
  await until("document.querySelector('.skill-page h1')?.innerText==='沙盘视频'", 'imported'); assert.ok(fs.existsSync(join(own, 'map-video/scripts/run.py'))); await shot('files')
  await press(button('加到对话')); await until("document.querySelector('.agent-reference.agent-skill')", 'attached')
  await run("localStorage.setItem('agent-provider','\"claude\"')"); await press("document.querySelector('.agent-choice')", 'agent'); await press("[...document.querySelectorAll('.agent-run-agents button')].find(b=>/Claude/.test(b.innerText))", 'Claude'); await key('Escape')
  await send('做一版')
  assert.ok(last().said.includes(join(own, 'map-video')) && last().said.includes('运行 scripts/run.py')); assert.ok(last().args.join(' ').includes(join(own, 'map-video')), 'may read it')

  // One that came with the project asks first, wherever it is chosen.
  await type('#agent-prompt', '/本片'); await until("document.querySelector('.composer-picker [role=option]')", 'picker'); assert.match(await run("document.querySelector('.composer-picker [role=option]').innerText"), /本片风格\s*项目/); await shot('picker')
  await key('Enter'); await until("document.querySelector('.confirm-dialog[open]')", 'the question'); assert.match(await run("document.querySelector('.confirm-dialog').innerText"), /references\/look\.md\nscripts\/check\.py/); await shot('ask')
  await press(button('取消', '.confirm-dialog')); await wait(200); assert.ok(!await run("!!document.querySelector('.agent-reference.agent-skill')"), 'not without a yes')
  await type('#agent-prompt', '/本片'); await until("document.querySelector('.composer-picker [role=option]')", 'picker'); await key('Enter'); await press(button('使用', '.confirm-dialog'), 'yes'); await until("document.querySelector('.agent-reference.agent-skill')", 'attached')
  await send('写一段'); assert.ok(last().said.includes(join(shared, 'house-style')))
  await type('#agent-prompt', '/本片'); await until("document.querySelector('.composer-picker [role=option]')", 'picker'); await key('Enter'); await until("document.querySelector('.agent-reference.agent-skill')", 'no second question')
  // Changed between choosing and sending: nothing of it reaches the agent.
  fs.writeFileSync(join(shared, 'house-style/scripts/check.py'), 'print(2)')
  const before = sent(); await type('#agent-prompt', '再写一段'); await run("document.querySelector('.agent-send[type=submit]').click()"); await until("/文件有变化/.test(document.querySelector('.agent-messages').innerText)", 'refused'); assert.equal(sent(), before)

  // Written for the project, and by an agent.
  await open(); await press(button('项目')); await press(button('新建技能')); await until("document.querySelector('.skill-place')", 'where'); assert.match(await run("document.querySelector('.skill-place').innerText"), /当前项目 · 灯塔/)
  await type('.skill-page form input', 'Shot list'); await type('.skill-page textarea', '列出镜头'); await shot('new'); await press(button('保存技能')); await until(card('Shot list'), 'made'); assert.ok(fs.existsSync(join(shared, 'shot-list/SKILL.md')))
  await press(card('Shot list')); assert.ok(!await run("!!document.querySelector('.skill-note')"), 'nothing to ask about one written here')
  await press(button('存为个人技能')); await until("document.querySelector('.skill-grid')", 'kept'); assert.ok(fs.existsSync(join(own, 'shot-list/SKILL.md')))
  await press(button('让 Agent 来写')); await until("document.querySelector('#agent-prompt').value==='帮我写一个技能：'", 'asks an agent'); assert.match(await run("document.querySelector('.agent-reference.agent-skill').innerText"), /写一个技能/)
  await send('帮我写一个技能：检查开头'); assert.ok(last().said.includes('.bohu/skills/'), 'and says where and how')
  // One of the library: installed from its page, or right where it is wanted.
  await open(); await press(card('成片审阅')); await until("document.querySelector('.skill-note.quiet')", 'what installing means'); await shot('library'); await press(button('安装'))
  await until(button('加到对话'), 'installed'); assert.ok(fs.existsSync(join(own, 'film-review/SKILL.md'))); await press(button('全部技能')); await until(card('成片审阅') + "?.innerText.includes('我的技能')", 'mine now')
  await run("document.querySelector('.skill-page [aria-label=关闭技能中心]').click()")
  await type('#agent-prompt', '/'); await until("document.querySelector('.composer-picker [role=option]')", 'picker'); assert.ok(!await run("document.querySelector('.composer-picker').innerText.includes('分镜制作')"), 'only what is installed')
  await type('#agent-prompt', '/分镜制'); await until("/分镜制作\\s*安装并使用/.test(document.querySelector('.composer-picker [role=option]')?.innerText)", 'looked for'); await shot('picker-install'); await key('Enter')
  await until("/分镜制作/.test(document.querySelector('.agent-reference.agent-skill')?.innerText)", 'installed and attached'); assert.ok(fs.existsSync(join(own, 'storyboard-production/SKILL.md')))
  await send('做三个镜头'); assert.ok(last().said.includes('media_sequence'))
  // With none at all the page says what they are for.
  for (const dir of [own, shared]) for (const name of fs.readdirSync(dir)) fs.rmSync(join(dir, name), { recursive: true })
  await open2(); await until("document.querySelector('.skill-section')&&!document.querySelector('.skill-card[data-problem]')&&/平常的任务不需要技能/.test(document.querySelector('.skill-intro').innerText)", 'none of one\'s own'); await shot('empty')
  await run("document.querySelector('.skill-page [aria-label=关闭技能中心]').click()"); await type('#agent-prompt', '/'); await until("document.querySelectorAll('.composer-picker [role=option]').length>=10", 'the library to choose from'); await key('Escape'); await type('#agent-prompt', '')
  nativeTheme.themeSource = 'dark'; await until("document.documentElement.dataset.theme==='dark'", 'dark'); await open2(); await until("document.querySelector('.skill-section')", 'in the dark'); await shot('dark')
  console.log('PASS moved, found, changed, edited, imported, asked, refused, given to the agent, project and personal, installed, removed')
}
const fail = error => { console.error('FAIL at', step, error); app.exit(1) }
setTimeout(() => fail(Error('Test timed out')), 90000)
app.on('quit', () => fs.rmSync(tmp, { recursive: true, force: true }))
app.once('browser-window-created', (_event, win) => {
  win.hide(); win.setBounds({ x: 0, y: 0, width: 1280, height: 860 }); win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load', async () => {
    const old = [{ id: 'old', group: '我的', title: '旧技能', summary: '以前写的', instructions: '先读后写' }]
    await win.webContents.executeJavaScript(`localStorage.setItem('workbench.personal-skills.v1',${JSON.stringify(JSON.stringify(old))})`)
    win.webContents.once('did-finish-load', () => test(win).then(() => app.exit(0), fail)); win.webContents.reload()
  })
})
require('../out/main/index.js')
