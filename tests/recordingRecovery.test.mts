import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {RecordingService} from '../src/main/recording/service.ts'
import {parseReplay,ReplayTimeline,verifyResources} from '../src/core/operations.ts'
import type {AgentSession} from '../src/core/agent.ts'

test('recording keeps terminal tool attempts immutable when a result recovers',async()=>{
 const base=await realpath(await mkdtemp(join(tmpdir(),'recording-recovery-')));const root=join(base,'project');const {mkdir}=await import('node:fs/promises');await mkdir(root)
 try{
  const service=new RecordingService(join(base,'output'));await service.start(root)
  const session:AgentSession={id:'s1',title:'recover',provider:'codex',cwd:root,createdAt:1,updatedAt:1,status:'running',activity:'waiting',requests:[],changes:[],messages:[{id:'tool-one',role:'tool',title:'Generate video',text:'interrupted',state:'failed',at:1}]}
  service.observeSession(session);service.observeSession({...session,messages:[{...session.messages[0],state:'completed',text:'saved'}]})
  const result=await service.stop();assert.equal(result.status.error,undefined)
  const bundle=parseReplay(JSON.parse(await readFile(result.path,'utf8')));const final=new ReplayTimeline(bundle).atSource(bundle.sourceDuration)
  assert.equal(final.tools.length,2);assert.equal(final.tools[0].status,'failed');assert.equal(final.tools[1].status,'completed');assert.match(final.tools[1].id,/:resume-1$/)
 }finally{await rm(base,{recursive:true,force:true})}
})
test('resume appends current observations without rewriting saved source operations',async()=>{
 const base=await realpath(await mkdtemp(join(tmpdir(),'recording-resume-')));const root=join(base,'project');const {mkdir}=await import('node:fs/promises');await mkdir(root)
 try{
  await writeFile(join(root,'script.md'),'first')
  const first=new RecordingService(join(base,'out'));await first.start(root);const saved=await first.stop();const original=parseReplay(JSON.parse(await readFile(saved.path,'utf8')))
  await writeFile(join(root,'script.md'),'second');await writeFile(join(root,'new.txt'),'delivery')
  const next=new RecordingService(join(base,'out'));await next.resume(root,original);const result=await next.stop();const bundle=parseReplay(JSON.parse(await readFile(result.path,'utf8')));await verifyResources(bundle.resources)
  assert.deepEqual(bundle.operations.slice(0,original.operations.length),original.operations)
  const state=new ReplayTimeline(bundle).atSource(bundle.sourceDuration);const file=Object.values(state.nodes).find(n=>n.name==='script.md')!
  assert.equal(file.versionIds.length,2);assert.ok(Object.values(state.nodes).some(n=>n.name==='new.txt'));assert.ok(bundle.operations.some(op=>op.type==='chapter.marked'))
 }finally{await rm(base,{recursive:true,force:true})}
})
