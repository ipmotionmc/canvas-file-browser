import { test } from 'node:test'
import assert from 'node:assert/strict'
import { realpath, mkdtemp, writeFile, rename, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RecordingService } from '../src/main/recording/service.ts'
import { ReplaySource } from '../src/renderer/src/sources/replaySource.ts'
import { parseReplay, verifyResources, ReplayTimeline, OperationRecorder, createReplayState } from '../src/core/operations.ts'
import { codexInput, claudeInput } from '../src/main/agents/imageInput.ts'
import type { AgentSession } from '../src/core/agent.ts'

test('native capture records files, stable identity, versions, actual geometry and conversation', async () => {
  const dir = await mkdtemp(join(tmpdir(),'cfb-capture-')), output = await mkdtemp(join(tmpdir(),'cfb-output-'))
  try {
    await writeFile(join(dir,'script.md'),'first draft')
    const recording = new RecordingService(output)
    await recording.start(dir,'session-test')
    const session: AgentSession = { id:'session-test', title:'真实任务', provider:'codex', cwd:await realpath(dir), createdAt:1, updatedAt:1, status:'running', activity:'创作中', messages:[{id:'m1',role:'assistant',text:'正在写',at:1}], requests:[],changes:[] }
    recording.observeSession(session)
    await rename(join(dir,'script.md'),join(dir,'story.md'))
    await writeFile(join(dir,'story.md'),'second draft')
    recording.observeSession({...session,status:'completed',messages:[{...session.messages[0],text:'完成'}]})
    recording.observeScene({root:{id:'local',path:await realpath(dir),name:'project',kind:'dir',size:0,mtime:0},viewport:{width:1200,height:760},frame:{width:1200,height:760},camera:{x:200,y:180,zoom:2},selected:null,directories:[{entry:{id:'local',path:await realpath(dir),name:'project',kind:'dir',size:0,mtime:0},layout:{format:'canvas-file-browser/layout',version:1,canvas:{width:1400,height:800},items:{'story.md':{x:170,y:220,width:330,height:190,scale:.75,originX:-30,z:3}}}}]})
    const result = await recording.stop()
    assert.equal(result.status.error,undefined)
    const bundle = parseReplay(JSON.parse(await readFile(result.path,'utf8')))
    await verifyResources(bundle.resources)
    const final = new ReplayTimeline(bundle).atSource(bundle.sourceDuration)
    const story = Object.values(final.nodes).find(n=>n.name==='story.md')!
    assert.ok(story)
    assert.equal(story.versionIds.length,2)
    assert.equal(final.messages[0].text,'完成')
    assert.equal(final.messages[0].complete,true)
    assert.equal(final.canvasLayouts?.root.items['story.md'].originX,-30)
    assert.equal(final.camera.zoom,2)
    assert.equal(JSON.stringify(bundle).includes(dir),false)
    const source = new ReplaySource(final,bundle.resources,id=>'blob:'+id)
    assert.equal((await source.list('root'))[0].name,'story.md')
    assert.equal((await source.readLayout('root')).document?.items['story.md'].scale,.75)
    const old = new ReplayTimeline(bundle).atSequence(bundle.operations.find(op=>op.type==='fs.committed')!.sequence)
    source.update(old)
    assert.equal((await source.list('root'))[0].name,'script.md')
  } finally { await rm(dir,{recursive:true,force:true}); await rm(output,{recursive:true,force:true}) }
})

test('scanned folders use native packing until a layout arrives, including after a backward seek', async () => {
  const recorder = new OperationRecorder(createReplayState(), {}, () => 0)
  const rect = { x: 40, y: 104, width: 600, height: 380 }
  for (const [index, actor] of ['filesystem', 'project-changes'].entries()) {
    recorder.append('fs.committed', {
      transactionId: 'scan-' + index,
      changes: [{ type: 'directory.created', id: 'dir-' + index, parentId: 'root', name: actor, rect }],
    }, { kind: 'external', id: actor })
  }
  const scanned = recorder.snapshot()
  const source = new ReplaySource(scanned, {}, () => '')
  assert.equal((await source.list('root')).length, 2)
  assert.deepEqual((await source.readLayout('root')).document?.items, {})
  assert.equal((await source.readLayout('dir-0')).document?.canvas, undefined)
  recorder.append('layout.changed', { changes: [{ nodeId: 'dir-0', rect: { ...rect, x: 75 } }] },
    { kind: 'user', id: 'canvas' })
  source.update(recorder.snapshot())
  const placed = (await source.readLayout('root')).document?.items
  assert.equal(placed?.filesystem.x, 75)
  assert.equal(placed?.['project-changes'], undefined)
  source.update(scanned)
  assert.deepEqual((await source.readLayout('root')).document?.items, {})
})

test('shared source resolves typed CSV and contained image references from the recorded version', async () => {
  const dir = await mkdtemp(join(tmpdir(),'cfb-csv-')), output = await mkdtemp(join(tmpdir(),'cfb-output-'))
  try {
    await writeFile(join(dir,'image.png'),Buffer.from([137,80,78,71]))
    await writeFile(join(dir,'finalize.mjs'),'export const done = true')
    await writeFile(join(dir,'legacy.txt'),Buffer.from([0xff,0xfe,0x61,0x00]))
    await writeFile(join(dir,'table.csv'),'文本,参考图\n"第一行\n第二行",image.png\n')
    await writeFile(join(dir,'table.csv.schema.json'),JSON.stringify({version:1,columns:[{name:'文本',type:'text'},{name:'参考图',type:'attachment'}]}))
    const capture = new RecordingService(output); await capture.start(dir)
    const result = await capture.stop(), bundle = parseReplay(JSON.parse(await readFile(result.path,'utf8')))
    const state = new ReplayTimeline(bundle).atSource(bundle.sourceDuration), source = new ReplaySource(state,bundle.resources,id=>'blob:'+id)
    const files = await source.list('root')
    assert.deepEqual((await source.readLayout('root')).document?.items, {})
    assert.ok(files.some(n=>n.name==='finalize.mjs'))
    await verifyResources(bundle.resources)
    const csv = files.find(n=>n.name==='table.csv')!
    assert.equal((await source.readCsv(csv.id)).data.rows[0][0],'第一行\n第二行')
    assert.equal((await source.csvAttachments(csv.id,['image.png']))[0].url?.startsWith('blob:'),true)
    assert.ok((await source.csvAttachments(csv.id,['../../image.png','https://remote/image.png'])) .every(r=>r.error))
  } finally { await rm(dir,{recursive:true,force:true}); await rm(output,{recursive:true,force:true}) }
})

test('image references use actual multimodal input for both installed agents', async () => {
  const dir = await mkdtemp(join(tmpdir(),'cfb-images-')), file = join(dir,'ref.png')
  try {
    await writeFile(file,Buffer.from([137,80,78,71]))
    const refs = [{path:file,name:'ref.png',kind:'file' as const}]
    assert.deepEqual((await codexInput('make video',refs))[1],{type:'localImage',path:file})
    const content = await claudeInput('make video',refs)
    assert.equal(content[1].type,'image')
    assert.equal('source' in content[1] && content[1].source.data,'iVBORw==')
  } finally { await rm(dir,{recursive:true,force:true}) }
})

test('message corrections are revisioned, reject stale replacement, and keep input immutable', () => {
  const recorder = new OperationRecorder(createReplayState(),{},()=>0), actor={kind:'agent' as const,id:'a'}
  recorder.append('session.started',{session:{id:'s',provider:'codex',title:'test',status:'idle',activity:''}},actor)
  recorder.append('message.created',{id:'m',sessionId:'s',role:'assistant',text:'draft',references:[]},actor)
  recorder.append('message.text.replaced',{id:'m',expectedRevision:0,text:'final'},actor)
  assert.throws(()=>recorder.append('message.text.replaced',{id:'m',expectedRevision:0,text:'stale'},actor))
  assert.equal(recorder.snapshot().messages[0].text,'final')
})

test('only observed pending generations appear as read-only canvas seed cards, including on rewind',async()=>{
  const empty=createReplayState()
  const job={jobId:'image-01',kind:'image',state:'running',outputPath:'灯.png',phase:'正在生成图片',recipe:{prompt:'铜灯',ratio:'16:9',model:'demo',size:'2K',references:[]}} as const
  const rec=new OperationRecorder(empty,{},()=>0)
  const actor={kind:'system' as const,id:'generation'}
  rec.append('generation.updated',job,actor)
  const active=rec.snapshot()
  const source=new ReplaySource(empty,{},()=>{throw Error('no network')})
  assert.deepEqual(await source.list('root'),[])
  const updates=[]
  source.onDirectoryChange(change=>updates.push(change.paths))
  source.update(active)
  const seed=(await source.list('root'))[0]
  assert.equal(seed.seed?.state,'running')
  assert.equal(seed.seed?.aspectRatio,'16:9')
  assert.equal(seed.name,'灯.seed.json')
  assert.equal(source.contentUrl(seed),'')
  assert.equal(Object.keys(active.nodes).length,1)
  rec.append('generation.updated',{...job,state:'succeeded',phase:'生成成功'},actor)
  source.update(rec.snapshot())
  assert.deepEqual(await source.list('root'),[])
  source.update(active)
  assert.equal((await source.list('root'))[0].seed?.promptPreview,'铜灯')
  assert.deepEqual(updates,[['root'],['root'],['root']])
})

test('a transient truncation is skipped but a file left empty is captured when stopping', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'capture-save-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, '分镜.csv')
  await writeFile(file, '第一稿')
  const recording = new RecordingService(join(dir, '.canvas'))
  await recording.start(dir)
  try {
    const session: AgentSession = {
      id: 'save', title: '保存', provider: 'codex', cwd: dir, createdAt: 1, updatedAt: 1,
      status: 'running', activity: '创作中', messages: [], requests: [], changes: [],
    }
    for (const text of ['', '第二稿', '']) {
      await writeFile(file, text)
      recording.observeSession(session)
      await recording.checkpoint()
    }
    const { path } = await recording.stop()
    const b = parseReplay(JSON.parse(await readFile(path, 'utf8')))
    const state = new ReplayTimeline(b).atSequence(b.operations.length)
    const node = Object.values(state.nodes).find(n => n.name === '分镜.csv')!
    assert.deepEqual(node.versionIds.map(id => b.resources[state.versions[id].resourceId].data), ['第一稿','第二稿',''])
  } finally {
    await recording.flush()
  }
})
