import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { worldRect } from '../website/src/player/geometry.ts'
import { OperationRecorder, ReplayTimeline, createReplayState, nodePath, parseReplay, reduceOperation, presentationAt, presentationDuration, sourceAt, validateSegments, recommendPresentation, verifyResources, type ReplayResource, type ReplayBundle, type FileChange, type TimeSegment } from '../src/core/operations.ts'
const actor = { kind: 'user' as const, id: 'user-1' }
const rect = { x: 20, y: 40, width: 280, height: 180 }
function asset(text: string): ReplayResource { const sha256 = createHash('sha256').update(text).digest('hex'); return { id: 'sha256:' + sha256, sha256, size: Buffer.byteLength(text), mime: 'text/plain', encoding: 'utf8', data: text } }
function fixture() {
  const a = asset('第一版'), b = asset('第二版'), unused = asset('不应进入导出的未引用资源')
  const resources = { [a.id]: a, [b.id]: b, [unused.id]: unused }
  let now = 100
  const recorder = new OperationRecorder(createReplayState('测试项目'), resources, () => now)
  const write = (versionId = 'v1', resourceId = a.id, expectedVersionId: string | null = null): FileChange => ({ type: 'file.written', id: 'file-1', parentId: 'root', name: '脚本.txt', versionId, resourceId, expectedVersionId, ...(expectedVersionId === null ? { initialRect: rect } : {}) })
  return { a, b, unused, resources, recorder, write, clock: (value: number) => { now = value } }
}
test('source time and presentation time are independently mapped, including holds and zero-duration cuts', () => {
  const segments: TimeSegment[] = [
    { id:'intro', from:0, to:1000, duration:1000, label:'开始', kind:'action' },
    { id:'wait', from:1000, to:10000, duration:100, label:'等待', kind:'wait' },
    { id:'read', from:10000, to:10000, duration:2000, label:'阅读', kind:'hold' },
    { id:'cut', from:10000, to:12000, duration:0, label:'略过停顿', kind:'wait' },
    { id:'result', from:12000, to:20000, duration:500, label:'交付', kind:'action' },
  ]
  validateSegments(segments, 20000)
  assert.equal(presentationDuration(segments), 3600)
  assert.equal(sourceAt(segments, 1050), 5500)
  assert.equal(sourceAt(segments, 2100), 10000)
  assert.equal(sourceAt(segments, 3100), 12000)
  assert.equal(sourceAt(segments, 3600), 20000)
  assert.equal(presentationAt(segments, 5500), 1050)
  assert.equal(presentationAt(segments, 11000), 3100)
  let last = -1
  for (let t = 0; t <= 3600; t += 10) { const now = sourceAt(segments, t); assert.ok(now >= last); last = now }
  assert.throws(() => validateSegments([{...segments[0], from:1}],1000), /连续/)
  assert.throws(() => validateSegments([{...segments[0], duration:-1}],1000), /连续/)
})
test('ingestion deduplicates source events, rejects conflicting duplicates and snapshots are isolated', () => {
  const f = fixture(), input = { transactionId:'create-1', changes:[f.write()] }
  const op = f.recorder.append('fs.committed', input, actor, { sourceId:'watch-1' })
  f.clock(200)
  assert.deepEqual(f.recorder.append('fs.committed', input, actor, { sourceId:'watch-1' }), op)
  assert.equal(f.recorder.snapshot().sequence, 1)
  assert.throws(() => f.recorder.append('fs.committed', { ...input, transactionId:'other' }, actor, { sourceId:'watch-1' }), /冲突/)
  const snapshot = f.recorder.snapshot(); snapshot.nodes['file-1'].name = '外部修改.txt'
  assert.equal(f.recorder.snapshot().nodes['file-1'].name, '脚本.txt')
  assert.throws(() => f.recorder.append('chapter.marked', { title:'乱序' }, actor, { at:-1 }), /顺序或时间/)
})
test('a filesystem commit is atomic and an invalid later change cannot leave an earlier directory behind', () => {
  const f = fixture(), before = f.recorder.snapshot()
  assert.throws(() => f.recorder.append('fs.committed', { transactionId:'invalid', changes:[{type:'directory.created',id:'new-dir',parentId:'root',name:'新目录',rect}, {...f.write(), resourceId:'missing'} as FileChange] }, actor), /版本或资源/)
  assert.deepEqual(f.recorder.snapshot(), before)
  const op = f.recorder.append('fs.committed', {transactionId:'valid',changes:[f.write()]},actor)
  assert.equal(op.sequence,1)
})
test('file identity survives moves, content versions do not modify layout and deletion retains historical bytes', () => {
  const f = fixture()
  f.recorder.append('fs.committed',{transactionId:'first',changes:[f.write(),{type:'directory.created',id:'archive',parentId:'root',name:'归档',rect}]},actor,{at:100})
  f.recorder.append('layout.changed',{changes:[{nodeId:'file-1',rect:{...rect,x:600}}]},actor,{at:200})
  f.recorder.append('fs.committed',{transactionId:'second',changes:[f.write('v2',f.b.id,'v1')]},actor,{at:300})
  assert.equal(f.recorder.snapshot().nodes['file-1'].rect.x,600)
  f.recorder.append('fs.committed',{transactionId:'move',changes:[{type:'node.moved',id:'file-1',parentId:'archive',name:'脚本定稿.txt',expectedParentId:'root',expectedName:'脚本.txt'}]},actor,{at:400})
  const s = f.recorder.snapshot()
  assert.equal(nodePath(s,'file-1'),'归档/脚本定稿.txt')
  assert.deepEqual(s.nodes['file-1'].versionIds,['v1','v2'])
  assert.equal(s.versions.v1.path,'脚本.txt')
  assert.throws(() => f.recorder.append('fs.committed',{transactionId:'stale',changes:[{...f.write('v3',f.b.id,'v1'),parentId:'archive',name:'脚本定稿.txt'} as FileChange]},actor,{at:500}),/前置版本或路径/)
  f.recorder.append('fs.committed',{transactionId:'delete',changes:[{type:'node.removed',id:'archive'}]},actor,{at:600})
  const pack = f.recorder.finish({id:'test-pack',title:'版本',description:''},undefined,700)
  const timeline = new ReplayTimeline(pack)
  assert.equal(timeline.atSource(400).nodes['file-1'].deleted,undefined)
  assert.equal(timeline.atSource(600).nodes['file-1'].deleted,true)
  assert.equal(pack.resources[f.a.id].data,'第一版')
  assert.equal(pack.resources[f.unused.id],undefined)
})
test('message chunks use revisions, completed messages reject more chunks and causality cannot point forward', () => {
  const f = fixture()
  f.recorder.append('session.started',{session:{id:'session',provider:'demo',title:'测试',status:'idle',activity:''}},actor)
  f.recorder.append('message.created',{id:'m1',sessionId:'session',role:'assistant',text:'',references:[]},actor)
  f.recorder.append('message.text.appended',{id:'m1',expectedRevision:0,text:'你好🚀'},actor)
  assert.throws(()=>f.recorder.append('message.text.appended',{id:'m1',expectedRevision:0,text:'重复'},actor),/前置版本/)
  f.recorder.append('message.completed',{id:'m1',expectedRevision:1},actor)
  assert.throws(()=>f.recorder.append('message.text.appended',{id:'m1',expectedRevision:2,text:'不应追加'},actor),/前置版本/)
  assert.throws(()=>f.recorder.append('chapter.marked',{title:'未来因果'},actor,{context:{causedBy:'future-op'}}),/因果/)
  assert.equal(f.recorder.snapshot().messages[0].text,'你好🚀')
})
test('unsupported operations, prototype keys, path escapes and directory cycles fail visibly', () => {
  const f=fixture()
  assert.throws(()=>f.recorder.append('fs.committed',{transactionId:'bad-name',changes:[{...f.write(),name:'../secret'} as FileChange]},actor),/名称/)
  assert.throws(()=>f.recorder.append('session.status.changed',{sessionId:'constructor',status:'running',activity:'bad'},actor),/状态无效/)
  f.recorder.append('fs.committed',{transactionId:'dirs',changes:[{type:'directory.created',id:'a',parentId:'root',name:'A',rect},{type:'directory.created',id:'b',parentId:'a',name:'B',rect}]},actor)
  assert.throws(()=>f.recorder.append('fs.committed',{transactionId:'cycle',changes:[{type:'node.moved',id:'a',parentId:'b',name:'A',expectedParentId:'root',expectedName:'A'}]},actor),/自身/)
  const pack=f.recorder.finish({id:'schema-test',title:'test',description:''},undefined,100)
  const changed=structuredClone(pack) as any;changed.operations[0].type='shell.execute'
  assert.throws(()=>parseReplay(changed),/不支持/)
  assert.throws(()=>parseReplay({...pack,version:2}),/版本不支持/)
})
test('resource integrity is checked independently of timestamps or filenames',async()=>{
  const f=fixture()
  await verifyResources(f.resources)
  const changed=structuredClone(f.resources);changed[f.a.id].data='篡改内容'
  await assert.rejects(verifyResources(changed),/资源校验失败/)
})
for (const filename of ['demo.canvas-replay.json','photography.canvas-replay.json','code.canvas-replay.json']) {
  test(`real ${filename}: arbitrary seeks equal an ordered reduction and resources verify`,async()=>{
    const bundle=parseReplay(JSON.parse(await readFile(new URL('../website/public/'+filename,import.meta.url),'utf8')))
    await verifyResources(bundle.resources)
    const timeline=new ReplayTimeline(bundle)
    const points=[0,bundle.sourceDuration,28000,800,125000,10000,bundle.sourceDuration/2,0,bundle.sourceDuration]
    for(const time of points){
      let expected=bundle.initial
      for(const op of bundle.operations) if(op.at<=time) expected=reduceOperation(expected,op,bundle.resources)
      assert.deepEqual(timeline.atSource(time),expected)
    }
    assert.deepEqual(timeline.atPresentation(presentationDuration(bundle.presentation.segments)),timeline.atSource(bundle.sourceDuration))
    assert.ok(presentationDuration(bundle.presentation.segments)<bundle.sourceDuration)
    const final=timeline.atSource(bundle.sourceDuration)
    assert.ok(Object.values(final.nodes).some(n=>n.versionIds.length>1))
    assert.equal(bundle.operations.some(op=>(op.type as string).includes('execute')),false)
  })
}

test('chat deliveries pin their observed file version even after later writes',()=>{
  const f=fixture()
  f.recorder.append('fs.committed',{transactionId:'first',changes:[f.write()]},actor)
  f.recorder.append('session.started',{session:{id:'session',provider:'demo',title:'版本引用',status:'idle',activity:''}},actor)
  f.recorder.append('message.created',{id:'delivery',sessionId:'session',role:'assistant',text:'第一版交付',references:['file-1']},actor)
  f.recorder.append('fs.committed',{transactionId:'second',changes:[f.write('v2',f.b.id,'v1')]},actor)
  f.recorder.append('message.created',{id:'history',sessionId:'session',role:'user',text:'查看之前的版本',references:['file-1'],referenceVersions:{'file-1':'v1'}},actor)
  assert.equal(f.recorder.snapshot().messages[0].referenceVersions?.['file-1'],'v1')
  assert.equal(f.recorder.snapshot().messages[1].referenceVersions?.['file-1'],'v1')
  assert.throws(()=>f.recorder.append('message.created',{id:'bad-ref',sessionId:'session',role:'user',text:'非法引用',references:['file-1'],referenceVersions:{'file-1':'unknown'}},actor),/引用版本/)
})


test('automatic pacing compresses idle gaps while preserving source coverage and reading time',()=>{
 const source=[{at:40000,type:'session.started'},{at:41000,type:'tool.updated'},{at:80000,type:'viewer.opened'},{at:95000,type:'viewer.closed'}]
 const segments=recommendPresentation(source,100000)
 validateSegments(segments,100000)
 assert.ok(presentationDuration(segments)<20000)
 assert.ok(segments.some(s=>s.label==='阅读成果'&&s.duration===6000))
 assert.equal(sourceAt(segments,presentationDuration(segments)),100000)
 assert.deepEqual(source.map(op=>op.at),[40000,41000,80000,95000])
})


test('nested directories retain local coordinates and resolve camera targets in world space',()=>{
 const f=fixture()
 f.recorder.append('fs.committed',{transactionId:'nested',changes:[{type:'directory.created',id:'a',parentId:'root',name:'A',rect:{...rect,x:200,y:100}},{type:'directory.created',id:'b',parentId:'a',name:'B',rect:{...rect,x:30,y:50}},{...f.write(),parentId:'b'} as FileChange]},actor)
 const state=f.recorder.snapshot()
 assert.deepEqual(worldRect(state,'file-1'),{...rect,x:250,y:190})
 assert.deepEqual(state.nodes['file-1'].rect,rect)
 assert.throws(()=>f.recorder.append('layout.changed',{changes:[{nodeId:'root',rect:{...rect,x:10}}]},actor),/保持原点/)
})


test('canvas camera supports a wide finite zoom range independently of directory layout',()=>{
 const f=fixture()
 f.recorder.append('canvas.camera.changed',{x:-100,y:200,zoom:1e-6},actor)
 f.recorder.append('canvas.camera.changed',{x:200,y:300,zoom:1e6},actor)
 assert.equal(f.recorder.snapshot().camera.zoom,1e6)
 assert.throws(()=>f.recorder.append('canvas.camera.changed',{x:0,y:0,zoom:0},actor),/镜头参数/)
 assert.throws(()=>f.recorder.append('canvas.camera.changed',{x:Infinity,y:0,zoom:1},actor),/镜头参数/)
})
