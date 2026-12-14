import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OperationRecorder, createReplayState, presentationAt, presentationDuration, sourceAt, validateSegments, type TimeSegment } from '../src/core/operations.ts'
import { withConversationPacing } from '../website/src/player/conversationPacing.ts'
import { buildTypingTracks } from '../website/src/player/typewriter.ts'

const actor={kind:'agent' as const,id:'agent'}
function fixture(replyAt=110){
 const r=new OperationRecorder(createReplayState(),{},()=>0)
 r.append('session.started',{session:{id:'s',title:'test',provider:'codex',status:'idle',activity:''}},actor,{at:0})
 r.append('message.created',{id:'u',sessionId:'s',role:'user',text:'先输入完整的需求，再让创作助手回答。'.repeat(5),references:[]},{kind:'user',id:'u'},{at:100})
 r.append('message.created',{id:'a',sessionId:'s',role:'assistant',text:'我会按照你的要求先写剧本，再制作视频。',references:[]},actor,{at:replyAt})
 return r.finish({id:'test',title:'test',description:''},[{id:'base',from:0,to:10000,duration:10000,kind:'action',label:'创作过程'}],10000)
}

test('reading time is inserted at the dialogue, delaying later source activity without changing OPs',()=>{
 const bundle=fixture(), original=JSON.stringify(bundle)
 const paced=withConversationPacing(bundle.operations,bundle.presentation.segments)
 validateSegments(paced,bundle.sourceDuration)
 assert.ok(presentationDuration(paced)>10000)
 assert.ok(presentationAt(paced,110)>presentationAt(bundle.presentation.segments,110))
 const tracks=buildTypingTracks(bundle.operations,paced)
 const userDone=tracks.get('u')!.at(-1)!.times.at(-1)!
 assert.ok(sourceAt(paced,userDone-100)<110,'Agent source event must wait during input')
 assert.ok(tracks.get('a')![0].times[0]>userDone)
 assert.deepEqual(withConversationPacing(bundle.operations,paced),paced,'export/import must not add the same holds twice')
 assert.equal(JSON.stringify(bundle),original)
})

test('existing quiet time is used before extending the replay',()=>{
 const bundle=fixture(5000)
 assert.deepEqual(withConversationPacing(bundle.operations,bundle.presentation.segments),bundle.presentation.segments)
})

test('a message at source zero can type during added reading time',()=>{
 const bundle=fixture()
 const first=bundle.operations.find(op=>op.type==='message.created')!
 first.at=0
 const paced=withConversationPacing(bundle.operations,bundle.presentation.segments)
 validateSegments(paced,bundle.sourceDuration)
 const tracks=buildTypingTracks(bundle.operations,paced)
 assert.ok(tracks.get('u')![0].times[0]<100)
 assert.ok(presentationAt(paced,110)>1000)
})
