import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { parseReplay, verifyResources, OperationRecorder, nodePath, type ReplayResource, type TimeSegment } from '../src/core/operations.ts'

const input = process.argv[2]
if (!input) throw new Error('Usage: build-remotion-replay.mts <original.canvas-replay.json>')
const original = parseReplay(JSON.parse(await readFile(input,'utf8')))
await verifyResources(original.resources)
const recorder = new OperationRecorder(original.initial, {...original.resources},()=>0)
const first = (test: (op:typeof original.operations[number])=>boolean) => original.operations.find(test)?.at
const promptAt = first(op=>op.type==='message.created' && op.data.role==='user') ?? 0
const codeAt = first(op=>op.type==='fs.committed' && op.at>promptAt && op.data.changes.some(c=>c.type==='file.written' && c.name==='ProductFilm.tsx')) ?? promptAt
const renderAt = first(op=>op.type==='tool.updated' && op.data.tool.detail.includes('npm run render') && op.at>codeAt) ?? codeAt
const viewAt = first(op=>op.type==='viewer.opened') ?? renderAt
const chapters = [
  {at:promptAt,title:'三张真实截图交给 Codex'},
  {at:codeAt,title:'代码、脚本与分镜落到目录'},
  {at:renderAt,title:'实际渲染与修正'},
  {at:viewAt,title:'在真实画布查看交付'},
].sort((a,b)=>a.at-b.at)
let chapter = 0
const ids = new Map<string,string>()
for (const op of original.operations) {
  while (chapter<chapters.length && chapters[chapter].at<=op.at) {
    recorder.append('chapter.marked',{title:chapters[chapter++].title},{kind:'user',id:'presentation-editor'},{at:op.at})
  }
  const context = op.context ? {...op.context, ...(op.context.causedBy ? {causedBy:ids.get(op.context.causedBy)} : {})} : undefined
  const copy = recorder.append(op.type,op.data as never,op.actor,{at:op.at,context})
  ids.set(op.id,copy.id)
}
// One observed export limitation in this first run: .mjs was not yet in the capture
// allowlist. Add the actual final source at export time, never invent an earlier event.
const supplement = new URL('../../canvas-file-browser-cases/16_Remotion真实演示/src/finalize.mjs',import.meta.url)
const bytes = await readFile(supplement), hash=createHash('sha256').update(bytes).digest('hex')
const resource:ReplayResource={id:'sha256:'+hash,sha256:hash,mime:'text/javascript',size:bytes.length,encoding:'utf8',data:bytes.toString('utf8')}
recorder.resources[resource.id]=resource
const state=recorder.snapshot(), src=Object.values(state.nodes).find(n=>!n.deleted && nodePath(state,n.id)==='src')!
recorder.append('fs.committed',{transactionId:'export-final-source',changes:[{type:'file.written',id:'export-finalize',parentId:src.id,name:'finalize.mjs',initialRect:{x:40,y:400,width:260,height:160},expectedVersionId:null,versionId:'export-finalize-v1',resourceId:resource.id}]},{kind:'system',id:'export-supplement'},{at:original.sourceDuration})
const boundaries=[0,...chapters.map(c=>c.at),original.sourceDuration].filter((x,i,a)=>i===0||x>a[i-1])
const weights=[3,9,10,14,15]
const segments:TimeSegment[]=boundaries.slice(0,-1).map((from,i)=>({id:'edit-'+i,from,to:boundaries[i+1],duration:(weights[i]??8)*1000,label:i===0?'准备截图':chapters[i-1]?.title??'查看成果',kind:i===0?'wait':'action'}))
segments.push({id:'final-hold',from:original.sourceDuration,to:original.sourceDuration,duration:4000,label:'成果可自由查看',kind:'hold'})
const bundle=recorder.finish({id:original.id,title:'三张截图 → Codex → Remotion 成片',description:'本机 Codex 真实执行、真实文件版本与共享 CanvasEngine 回放。原始录制未改写；只压缩展示时间、增加章节，并在导出时补充实际 finalize.mjs 文件。'},segments,original.sourceDuration)
const final=recorder.snapshot()
bundle.presentation.featuredNodeIds=['output/素材画布-产品推荐.mp4','分镜表.csv','src/ProductFilm.tsx','中文创意脚本.md'].map(path=>Object.values(final.nodes).find(n=>!n.deleted&&nodePath(final,n.id)===path)!.id)
await verifyResources(bundle.resources); parseReplay(bundle)
await writeFile(new URL('../website/public/remotion-real.canvas-replay.json',import.meta.url),JSON.stringify(bundle))
console.log(JSON.stringify({id:bundle.id,sourceSeconds:bundle.sourceDuration/1000,playSeconds:segments.reduce((n,s)=>n+s.duration,0)/1000,operations:bundle.operations.length,resources:Object.keys(bundle.resources).length,chapters},null,2))
