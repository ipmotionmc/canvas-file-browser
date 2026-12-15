import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { OperationRecorder, createReplayState, ReplayTimeline, sourceAt, type ReplayMessage, type TimeSegment } from '../src/core/operations.ts'
import { withConversationPacing } from '../website/src/player/conversationPacing.ts'
import { buildTypingTracks, typedMessage, typingAt, typingCheckpoint, presentedText, messageIsVisible } from '../website/src/player/typewriter.ts'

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
  const paced=withConversationPacing(bundle.operations,bundle.presentation.segments)
  const tracks=buildTypingTracks(bundle.operations,paced), timeline=new ReplayTimeline(bundle)
  let partialFrames=0
  const duration=paced.reduce((sum,s)=>sum+s.duration,0)
  for(let time=0;time<duration;time+=33){
    const state=timeline.atSource(sourceAt(paced,time))
    for(const m of state.messages){const view=typedMessage(m,tracks,time,empty);if(view.text && view.typing)partialFrames++}
  }
  assert.ok(partialFrames>100)
  const final=timeline.atSource(bundle.sourceDuration)
  for(const m of final.messages)assert.deepEqual(typedMessage(m,tracks,duration,empty),{text:presentedText(m),typing:false})
})

test('the first short-drama reply stays partial after the input finishes',async()=>{
  const bundle=JSON.parse(await readFile(new URL('../website/public/breakup-real.canvas-replay.json',import.meta.url),'utf8'))
  const paced=withConversationPacing(bundle.operations,bundle.presentation.segments)
  const tracks=buildTypingTracks(bundle.operations,paced), timeline=new ReplayTimeline(bundle)
  const first=bundle.operations.find((op:any)=>op.type==='message.created' && op.data.role==='assistant')
  const firstTrack=tracks.get(first.data.id)!
  const start=firstTrack[0].times[0]
  const time=start+650
  const state=timeline.atSource(sourceAt(paced,time))
  const reply=state.messages.find(m=>m.id===first.data.id)!
  const view=typedMessage(reply,tracks,time,empty)
  const user=state.messages.find(m=>m.role==='user')!
  assert.equal(typedMessage(user,tracks,time,empty).typing,false)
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
  assert.equal(typingAt([request],tracks,300,typingCheckpoint(300,[request]))?.text,partial.text)
  assert.equal(typingAt([request],tracks,4500,empty),undefined)
})

test('a submitted prompt can be scrubbed by grapheme with pauses inside its existing time budget',()=>{
  const text='👩🏽‍🚀出发，去海边。天亮了'
  const recorder=new OperationRecorder(createReplayState(),{},()=>0)
  recorder.append('session.started',{session:{id:'s',title:'test',provider:'codex',status:'idle',activity:''}},actor,{at:0})
  recorder.append('message.created',{id:'request',sessionId:'s',role:'user',text,references:[]},{kind:'user',id:'user'},{at:1000})
  const pack=recorder.finish({id:'request-test',title:'test',description:''},segments,10000)
  const tracks=buildTypingTracks(pack.operations,segments)
  const messages=new ReplayTimeline(pack).atSource(1000).messages
  const at=(time:number)=>typingAt(messages,tracks,time,typingCheckpoint(time,messages))
  const {times}=tracks.get('request')![0]
  assert.ok(Math.abs(times.at(-1)!-800)<1e-6)
  assert.ok(times[4]-times[3]>times[2]-times[1])
  assert.ok(times[8]-times[7]>times[4]-times[3])
  assert.equal(at(times[0]-1)?.hidden,true)
  assert.equal(at(times[0])?.text,'👩🏽‍🚀')
  assert.equal(at(times[7])?.text,'👩🏽‍🚀出发，去海边。')
  assert.equal(at(times.at(-1)!),undefined)
  assert.deepEqual(at(times[2]),typingAt(messages,tracks,times[2],empty))
  assert.equal(at(times[2])?.text,'👩🏽‍🚀出发')
  assert.equal(messages[0].text,text)
})

test('a response waits for user input and the next turn waits for the response',()=>{
  const recorder=new OperationRecorder(createReplayState(),{},()=>0)
  recorder.append('session.started',{session:{id:'s',title:'test',provider:'codex',status:'idle',activity:''}},actor,{at:0})
  const input=(id:string,role:'user'|'assistant',text:string,at:number)=>recorder.append('message.created',{id,sessionId:'s',role,text,references:[]},role==='user'?{kind:'user',id:'user'}:actor,{at})
  input('u1','user','请用这些照片制作一分钟的短剧。',100)
  input('a1','assistant','我会先设计剧本，再创建分镜。',110)
  input('u2','user','请再加上字幕。',120)
  input('a2','assistant','好的，字幕会和画面一起交付。',130)
  const pack=recorder.finish({id:'turns',title:'test',description:''},[{id:'all',from:0,to:10000,duration:10000,kind:'action',label:'完整'}],10000)
  const tracks=buildTypingTracks(pack.operations,pack.presentation.segments), state=new ReplayTimeline(pack).atSource(10000)
  let previousEnd=0
  for(const m of state.messages){
    const versions=tracks.get(m.id)!, starts=versions[0].times[0], end=versions.at(-1)!.times.at(-1)!
    assert.ok(starts>previousEnd)
    assert.equal(messageIsVisible(m,tracks,starts-1,empty),false)
    assert.equal(messageIsVisible(m,tracks,starts,empty),true)
    assert.equal(typedMessage(m,tracks,end,empty).typing,false)
    previousEnd=end
  }
  const time=tracks.get('u1')![0].times[3]
  assert.equal(typedMessage(state.messages[0],tracks,time,empty).typing,true)
  assert.equal(messageIsVisible(state.messages[1],tracks,time,empty),false)
  assert.equal(messageIsVisible(state.messages[1],tracks,time,typingCheckpoint(time,state.messages)),true)
})

test('all turns in the real short-drama replay stay ordered and fit its duration',async()=>{
  const bundle=JSON.parse(await readFile(new URL('../website/public/breakup-real.canvas-replay.json',import.meta.url),'utf8'))
  const paced=withConversationPacing(bundle.operations,bundle.presentation.segments)
  const tracks=buildTypingTracks(bundle.operations,paced), timeline=new ReplayTimeline(bundle)
  const duration=paced.reduce((total:number,s:TimeSegment)=>total+s.duration,0)
  const final=timeline.atSource(bundle.sourceDuration)
  const ends=new Map<string,number>()
  for(const m of final.messages){
    const versions=tracks.get(m.id)!
    const start=versions[0].times[0], end=Math.max(...versions.map(v=>v.times.at(-1)??v.at))
    assert.ok(start>=(ends.get(m.sessionId)??0),m.id+' overlaps the preceding message')
    assert.ok(end<=duration,m.id+' exceeds the replay duration')
    assert.equal(typedMessage(m,tracks,duration,empty).typing,false)
    ends.set(m.sessionId,end)
  }
  const firstUser=final.messages.find(m=>m.role==='user')!, firstReply=final.messages.find(m=>m.role==='assistant')!
  const beforeUserFinishes=tracks.get(firstUser.id)!.at(-1)!.times.at(-1)!-100
  const during=timeline.atSource(sourceAt(paced,beforeUserFinishes))
  assert.equal(during.messages.some(m=>m.id===firstReply.id),false)
  assert.equal(messageIsVisible(firstReply,tracks,beforeUserFinishes,empty),false)
})
