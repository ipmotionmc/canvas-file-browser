import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { OperationRecorder, createReplayState, ReplayTimeline, sourceAt, type ReplayMessage, type TimeSegment } from '../src/core/operations.ts'
import { buildTypingTracks, typedMessage, typingCheckpoint, presentedText } from '../website/src/player/typewriter.ts'

const segments: TimeSegment[] = [{ id:'compressed', from:0, to:10000, duration:1000, label:'压缩等待', kind:'action' }]
const actor = { kind:'agent' as const, id:'agent' }
function recording(text = 'abcdefghij') {
  const recorder = new OperationRecorder(createReplayState(),{},()=>0)
  recorder.append('session.started',{session:{id:'s',title:'test',provider:'codex',status:'idle',activity:''}},actor,{at:0})
  recorder.append('message.created',{id:'m',sessionId:'s',role:'assistant',text,references:[]},actor,{at:1000})
  return recorder
}
const message = (text:string):ReplayMessage => ({ id:'m', sessionId:'s', role:'assistant', text, revision:0, complete:false, references:[] })
const empty = typingCheckpoint(0,[])

test('compressed full replies reveal smoothly and are deterministic when paused',()=>{
  const recorder=recording(), tracks=buildTypingTracks(recorder.finish({id:'test',title:'test',description:''},segments,10000).operations,segments)
  const partial=typedMessage(message('abcdefghij'),tracks,210,empty)
  assert.ok(partial.text.length>0 && partial.text.length<10)
  assert.equal(partial.typing,true)
  assert.deepEqual(typedMessage(message('abcdefghij'),tracks,210,empty),partial)
  assert.deepEqual(typedMessage(message('abcdefghij'),tracks,900,empty),{text:'abcdefghij',typing:false})
})

test('typing never reveals a token before it was observed',()=>{
  const recorder=recording('abc')
  recorder.append('message.text.appended',{id:'m',expectedRevision:0,text:'def'},actor,{at:7000})
  const tracks=buildTypingTracks(recorder.finish({id:'test',title:'test',description:''},segments,10000).operations,segments)
  assert.equal(typedMessage(message('abc'),tracks,650,empty).text,'abc')
  assert.equal(typedMessage(message('abcdef'),tracks,701,empty).text,'abc')
  assert.equal(typedMessage(message('abcdef'),tracks,1000,empty).text,'abcdef')
})

test('seek checkpoints show the exact snapshot and resume without retyping old text',()=>{
  const recorder=recording('abcdef')
  recorder.append('message.text.appended',{id:'m',expectedRevision:0,text:'ghij'},actor,{at:6000})
  const tracks=buildTypingTracks(recorder.finish({id:'test',title:'test',description:''},segments,10000).operations,segments)
  const checkpoint=typingCheckpoint(200,[message('abcdef')])
  assert.equal(typedMessage(message('abcdef'),tracks,200,checkpoint).text,'abcdef')
  assert.equal(typedMessage(message('abcdef'),tracks,201,checkpoint).text,'abcdef')
  assert.equal(typedMessage(message('abcdefghij'),tracks,650,checkpoint).text.startsWith('abcdef'),true)
  assert.equal(typedMessage(message('abcdefghij'),tracks,1000,checkpoint).text,'abcdefghij')
})

test('graphemes stay intact and a correction cannot expose the old suffix',()=>{
  const recorder=recording('👩🏽‍🚀你好旧稿')
  recorder.append('message.text.replaced',{id:'m',expectedRevision:0,text:'👩🏽‍🚀你好新稿'},actor,{at:5000})
  const tracks=buildTypingTracks(recorder.finish({id:'test',title:'test',description:''},segments,10000).operations,segments)
  assert.equal(typedMessage(message('👩🏽‍🚀你好旧稿'),tracks,135,empty).text,'👩🏽‍🚀')
  assert.equal(typedMessage(message('👩🏽‍🚀你好新稿'),tracks,505,empty).text,'👩🏽‍🚀你好')
  assert.equal(typedMessage(message('👩🏽‍🚀你好新稿'),tracks,1000,empty).text,'👩🏽‍🚀你好新稿')
})

test('real 55-second recording has partial typing frames and complete final replies',async()=>{
  const bundle=JSON.parse(await readFile(new URL('../website/public/remotion-real.canvas-replay.json',import.meta.url),'utf8'))
  const tracks=buildTypingTracks(bundle.operations,bundle.presentation.segments), timeline=new ReplayTimeline(bundle)
  let partialFrames=0
  for(let time=0;time<55000;time+=33){
    const state=timeline.atSource(sourceAt(bundle.presentation.segments,time))
    for(const m of state.messages){const view=typedMessage(m,tracks,time,empty);if(view.text && view.typing)partialFrames++}
  }
  assert.ok(partialFrames>100)
  const final=timeline.atSource(bundle.sourceDuration)
  for(const m of final.messages)assert.deepEqual(typedMessage(m,tracks,55000,empty),{text:presentedText(m),typing:false})
})

test('the first short-drama reply stays partial while later tool and message events arrive',async()=>{
  const bundle=JSON.parse(await readFile(new URL('../website/public/breakup-real.canvas-replay.json',import.meta.url),'utf8'))
  const tracks=buildTypingTracks(bundle.operations,bundle.presentation.segments), timeline=new ReplayTimeline(bundle)
  const first=bundle.operations.find((op:any)=>op.type==='message.created' && op.data.role==='assistant')
  const firstTrack=tracks.get(first.data.id)!
  const start=firstTrack[0].at
  const time=start+650
  const state=timeline.atSource(sourceAt(bundle.presentation.segments,time))
  const reply=state.messages.find(m=>m.id===first.data.id)!
  const view=typedMessage(reply,tracks,time,empty)
  assert.ok(state.tools.length>0)
  assert.ok(state.messages.filter(m=>m.role==='assistant').length>1)
  assert.ok(view.text.length>0 && view.text.length<reply.text.length)
  assert.equal(view.typing,true)
  const firstTyping=state.messages.find(m=>m.role==='assistant' && typedMessage(m,tracks,time,empty).typing)
  assert.equal(firstTyping?.id,reply.id)
})

test('opening user requests type their visible excerpt and preserve full source text',()=>{
  const text='制作一分钟原创短剧《你只会画饼》。'.repeat(80)
  const recorder=new OperationRecorder(createReplayState(),{},()=>0)
  recorder.append('session.started',{session:{id:'s',title:'test',provider:'codex',status:'idle',activity:''}},actor,{at:0})
  recorder.append('message.created',{id:'request',sessionId:'s',role:'user',text,references:[]},{kind:'user',id:'user'},{at:0})
  const pack=recorder.finish({id:'request-test',title:'test',description:''},[{id:'intro',from:0,to:10000,duration:10000,kind:'action',label:'开始'}],10000)
  const tracks=buildTypingTracks(pack.operations,pack.presentation.segments)
  const request:ReplayMessage={...message(text),id:'request',role:'user'}
  const partial=typedMessage(request,tracks,300,empty)
  assert.ok(partial.text.length>0 && partial.text.length<150)
  assert.equal(partial.typing,true)
  assert.equal(typedMessage(request,tracks,4600,empty).text,text.slice(0,150))
  assert.equal(typedMessage(request,tracks,4600,empty).typing,false)
  assert.equal(new ReplayTimeline(pack).atSource(10000).messages[0].text,text)
  assert.equal(typedMessage(request,tracks,100,typingCheckpoint(100,[request])).text,text.slice(0,150))
})
