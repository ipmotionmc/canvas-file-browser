import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseReplay, verifyResources, OperationRecorder, ReplayTimeline, nodePath, type TimeSegment } from '../src/core/operations.ts'

const input=process.argv[2]
if(!input) throw new Error('Usage: build-short-drama-replay.mts <native-recording.canvas-replay.json>')
const original=parseReplay(JSON.parse(await readFile(input,'utf8')))
await verifyResources(original.resources)
const originalFinal=new ReplayTimeline(original).atSequence(original.operations.length)
const findFile=(path:string)=>Object.values(originalFinal.nodes).find(n=>!n.deleted && nodePath(originalFinal,n.id)===path)
const film=findFile('output/你只会画饼_60秒.mp4')
if(!film) throw new Error('The final minute-long film must exist in the native recording before export.')
const firstWrite=(predicate:(name:string)=>boolean)=>original.operations.find(op=>op.type==='fs.committed' && op.data.changes.some(c=>c.type==='file.written' && predicate(c.name)))?.at
const finalAt=[...original.operations].reverse().find(op=>op.type==='fs.committed' && op.data.changes.some(c=>c.type==='file.written' && c.id===film.id))?.at
const reviewAt=original.operations.find(op=>op.type==='viewer.opened' && op.data.nodeId===film.id && op.at >= (finalAt ?? 0))?.at
const stages=[
  {at:0,title:'一句需求：一分钟分手短剧',duration:7000},
  {at:firstWrite(name=>name==='03_分镜表.csv'),title:'剧本与 CSV 分镜',duration:13000},
  {at:firstWrite(name=>/^(林晚|周屿)\.(jpg|png|webp)$/.test(name)),title:'男女主形象落地',duration:14000},
  {at:firstWrite(name=>/^0[1-4]_.*\.mp4$/.test(name)),title:'四段真实镜头逐一生成',duration:17000},
  {at:finalAt,title:'剪辑成一分钟',duration:10000},
  {at:reviewAt,title:'在画布中验收成果',duration:8000},
].filter((s):s is {at:number;title:string;duration:number}=>s.at!==undefined)
.sort((a,b)=>a.at-b.at)
.filter((s,i,a)=>i===0 || s.at>a[i-1].at)
const recorder=new OperationRecorder(original.initial,{...original.resources},()=>0)
let stage=0
const ids=new Map<string,string>()
for(const op of original.operations){
  while(stage<stages.length && stages[stage].at<=op.at){recorder.append('chapter.marked',{title:stages[stage].title},{kind:'user',id:'presentation-editor'},{at:stages[stage].at});stage++}
  const context=op.context ? {...op.context,...(op.context.causedBy?{causedBy:ids.get(op.context.causedBy)}:{})}:undefined
  const copy=recorder.append(op.type,op.data as never,op.actor,{at:op.at,context});ids.set(op.id,copy.id)
}
const segments:TimeSegment[]=stages.map((s,i)=>({id:'drama-'+i,from:s.at,to:stages[i+1]?.at ?? original.sourceDuration,duration:s.duration,kind:'action',label:s.title}))
segments.push({id:'drama-final-hold',from:original.sourceDuration,to:original.sourceDuration,duration:5000,kind:'hold',label:'成果可以自由打开'})
const bundle=recorder.finish({id:'breakup-drama-1',title:'你只会画饼 · 一分钟 AI 短剧',description:'本机 Codex 真实创作：CSV 分镜、Nano Banana 2 男女主参考、Seedance 2.0 四段镜头与一分钟剪辑。聊天、文件版本、画布和文件预览来自原始录制；官网仅压缩展示时间并添加章节，不重新执行工具。'},segments,original.sourceDuration)
const final=recorder.snapshot()
bundle.presentation.featuredNodeIds=['output/你只会画饼_60秒.mp4','03_分镜表.csv','characters/林晚.jpg','characters/周屿.png','02_完整剧本.md'].map(path=>Object.values(final.nodes).find(n=>!n.deleted && nodePath(final,n.id)===path)?.id).filter((id):id is string=>!!id)
parseReplay(bundle);await verifyResources(bundle.resources)
const output=resolve('website/public/breakup-real.canvas-replay.json')
await writeFile(output,JSON.stringify(bundle))
console.log(JSON.stringify({output,sourceSeconds:original.sourceDuration/1000,replaySeconds:segments.reduce((n,s)=>n+s.duration,0)/1000,operations:bundle.operations.length,resources:Object.keys(bundle.resources).length,chapters:stages.map(s=>s.title)}))
