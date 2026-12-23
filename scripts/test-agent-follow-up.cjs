// npm run build && node_modules/.bin/electron scripts/test-agent-follow-up.cjs
// Real Electron, IPC and Claude SDK. A deterministic stream-json peer replaces the model.
const { app } = require('electron')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, delimiter } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'bohu-queue-')))
const profile = join(tmp, 'profile'), root = join(tmp, 'project')
mkdirSync(profile)
mkdirSync(root)
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.dock?.hide()
const session = { id:randomUUID(), title:'Follow-up test', provider:'claude', projectRoot:root, cwd:root,
  createdAt:1000, updatedAt:1000, status:'idle', activity:'', messages:[], requests:[], changes:[] }
writeFileSync(join(profile,'agent-sessions.json'), JSON.stringify({version:1,sessions:[session]}))
writeFileSync(join(profile,'config.json'),JSON.stringify({root}))
process.env.PATH = tmp + delimiter + process.env.PATH
writeFileSync(join(tmp,'claude'), `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('2.1.311 (test)'); process.exit(0) }
const send = data => console.log(JSON.stringify(data))
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
 const data = JSON.parse(line)
 if(data.type==='control_request') send({type:'control_response',response:{subtype:'success',request_id:data.request_id,response:{}}})
 if(data.type!=='user')return
 const text=data.message.content[0].text
 const session_id='dcbbbf5b-4b1f-41a8-8c22-5c0e20e3c3f0'
 if(text.startsWith('start')) { send({type:'system',subtype:'init',session_id});return }
 const result=text.startsWith('steer')?'accepted-steering':'accepted-queue'
 send({type:'assistant',session_id,message:{id:'answer',content:[{type:'text',text:result}]}})
 send({type:'result',session_id,subtype:'success',is_error:false,result,queued_turn_count:0})
 send({type:'system',subtype:'status',status:'idle',session_id})
})
`, {mode:0o700})
async function test(win) {
  const web=win.webContents
  const run=code=>web.executeJavaScript(code)
  const until=async code=>{
    for(let n=0;n<300;n++){if(await run('!!('+code+')'))return;await wait(55)}
    throw Error('Timeout: '+code+' '+await run("document.querySelector('.agent-inline-error')?.textContent || document.querySelector('.agent-messages')?.innerText.slice(-260)"))
  }
  const input='document.querySelector("#agent-prompt")'
  const enter=async(text,key)=>{
    await run(`(()=>{const el=${input};el.focus();Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,${JSON.stringify(text)}); el.dispatchEvent(new Event('input',{bubbles:true}));})()`)
    await wait(60)
    await run(`${input}.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}))`)
  }
  await until(input)
  await until("document.querySelector('.agent-choice')?.innerText.includes('Claude')")
  assert.equal(await run("window.desktop.agent.snapshot().then(s=>s.installations.find(i=>i.provider==='claude').executable)"),join(tmp,'claude'))
  await enter('start','Enter')
  await until("document.querySelector('.agent-send.stop')")
  await enter('edit this','Tab')
  await until("document.querySelector('.queued-prompt')")
  await run("document.querySelector('.queued-prompt button').click()")
  await until(input+".value==='edit this'")
  await enter('queued','Tab')
  await until("document.querySelector('.queued-prompt span')?.textContent==='queued'")
  await until(input+".value===''")
  if (process.env.BOHU_TEST_SHOT) {
    await wait(250)
    const rect=await run("(()=>{const {x,y,width,height}=document.querySelector('.desktop-dock').getBoundingClientRect();return {x:Math.floor(x),y:Math.floor(y),width:Math.floor(width),height:Math.floor(height)}})()")
    writeFileSync(process.env.BOHU_TEST_SHOT,(await web.capturePage(rect)).toPNG())
  }
  const sizes=await run("(()=>{const e=document.querySelector('.agent-tools');return [e.scrollWidth,e.clientWidth]})()")
  assert.ok(sizes[0]<=sizes[1]+1,JSON.stringify(sizes))
  await enter('steer','Enter')
  await until("document.querySelector('.agent-messages')?.innerText.includes('accepted-queue') && !document.querySelector('.agent-send.stop')")
  const data=await run("window.desktop.agent.snapshot().then(s=>s.sessions[0])")
  assert.deepEqual(data.messages.map(m=>m.text),['start','steer','accepted-steering','queued','accepted-queue'])
  assert.ok(data.messages[1].steering)
  assert.equal(data.status,'completed')
  console.log('PASS Enter, Tab, retrieve, Claude stream, FIFO and queue handoff', sizes)
}
const fail=error=>{console.error(error);app.exit(1)}
setTimeout(()=>fail(Error('Test timed out')),45000)
app.on('quit',()=>rmSync(tmp,{recursive:true,force:true}))
app.once('browser-window-created',(_event,win)=>{
  win.hide()
  win.webContents.setBackgroundThrottling(false)
  win.webContents.once('did-finish-load',()=>test(win).then(()=>app.exit(0),fail))
})
require('../out/main/index.js')
