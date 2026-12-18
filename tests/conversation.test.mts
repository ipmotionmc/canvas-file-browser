import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deliveryContext } from '../src/main/agents/conversation.ts'
import { sequenceLookupMiss } from '../src/core/media.ts'
import type { AgentMessage } from '../src/core/agent.ts'

test('follow-ups see only in-project receipts, not command output, pending paths or deleted media', () => {
  const tool = { role:'tool' as const, text:'private output', at:1, state:'completed' as const }
  const receipt = (id:string, outputPath:string, state='succeeded'):AgentMessage => ({
    ...tool, id:'media-job:'+id,
    text: JSON.stringify({ kind:'image', jobId:id, outputPath, state, references:[], phase:'private phase',createdAt:1, updatedAt:2 }),
  })
  const session = {
    cwd:'/project',
    changes:[{path:'/project/deleted.jpg',kind:'deleted' as const,name:'deleted.jpg'}],
    messages:[
      {...tool,id:'cmd'},receipt('a','01.jpg'),receipt('b','deleted.jpg'),receipt('c','not-yet.mp4','running'),
      receipt('d','../outside.jpg'),receipt('e','.canvas/history.json'),
      {...tool,id:'cut',assemblyStep:{file:{path:'/project/film.mp4',name:'film.mp4',kind:'file' as const}}},
    ],
  }
  const context=deliveryContext(session)
  assert.deepEqual(JSON.parse(context.split('\n').at(-1)!),[
    {kind:'image',state:'saved',file:'01.jpg'}, {kind:'image',state:'running'}, {kind:'film',state:'saved',file:'film.mp4'},
  ])
  assert.equal(deliveryContext({...session,messages:[]}), '')
})

test('only a missing sequence lookup is a neutral result, never a submission failure', () => {
  const lookup = {state:'failed' as const,title:'media_sequence_status',text:'{"error":"此会话没有该分镜计划"}'}
  assert.ok(sequenceLookupMiss(lookup))
  assert.ok(sequenceLookupMiss({...lookup,title:'mcp__canvas_media__media_sequence_status'}))
  assert.ok(!sequenceLookupMiss({...lookup,title:'media_sequence'}))
  assert.ok(!sequenceLookupMiss({...lookup,text:'{"error":"查询超时"}'}))
  assert.ok(!sequenceLookupMiss({...lookup,text:'invalid data'}))
})
