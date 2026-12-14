import { MAX_REPLAY_FILE_BYTES } from '../../../src/core/replay/limits'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ResourceUrls, bundleFilename } from '../resources'
import { viewerFile, type Viewer } from './format'
import { embedded } from '../config'
import { typingCheckpoint } from './typewriter'
import { withConversationPacing } from './conversationPacing'
import { CASES } from '../cases'
import type { ReplayBundle, ReplayCamera } from '../../../src/core/operations'
import { ReplayTimeline, parseReplay, verifyResources, presentationDuration, sourceAt } from '../../../src/core/operations'

/** Pure playback orchestration. Recording lives in the native host, never in a mock agent. */
export function useReplayController(initialBundle: ReplayBundle) {
  const [customLoaded,setCustomLoaded] = useState(new URLSearchParams(location.search).has('replay'))
  const [bundle,setBundle] = useState(initialBundle), [segments,setSegments] = useState(() => withConversationPacing(initialBundle.operations, initialBundle.presentation.segments))
  const [typingFrom,setTypingFrom] = useState(() => typingCheckpoint(0,initialBundle.initial.messages))
  const [time,setTime] = useState(0), [playing,setPlaying] = useState(false), [speed,setSpeed] = useState(1)
  const [manualViewer,setManualViewer] = useState<Viewer | undefined>(), [manualCamera,setManualCamera] = useState<ReplayCamera | null>(null)
  const [showOps,setShowOps] = useState(false), [showEmbed,setShowEmbed] = useState(false), [showPacing,setShowPacing] = useState(false)
  const [notice,setNotice] = useState(''), [loading,setLoading] = useState(false), [copied,setCopied] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null), player = useRef<HTMLElement>(null), timeRef = useRef(time), importTicket = useRef(0)
  const timeline = useMemo(()=>new ReplayTimeline(bundle),[bundle])
  const duration = presentationDuration(segments), sourceTime = sourceAt(segments,time)
  const sequence = bundle.operations.findLastIndex(op=>op.at<=sourceTime)+1
  const state = useMemo(()=>timeline.atSequence(sequence),[timeline,sequence])
  const resources = bundle.resources
  const urls = useMemo(()=>new ResourceUrls(resources),[resources])
  useEffect(()=>()=>urls.dispose(),[urls])
  const viewer = manualViewer === undefined ? state.viewer : manualViewer, camera = manualCamera ?? state.camera
  const sourceChapters = bundle.operations.filter(op=>op.type==='chapter.marked')
  const editedChapters = sourceChapters.filter(op=>segments.some(segment=>segment.from===op.at && segment.label===op.data.title))
  const chapters = editedChapters.length ? editedChapters : sourceChapters
  const currentChapter = chapters.findLast(op=>op.at<=sourceTime)
  const activeSegment = segments.find((_,i)=>time<presentationDuration(segments.slice(0,i+1))) ?? segments.at(-1)!
  const totalFiles = Object.values(state.nodes).filter(n=>n.kind==='file' && !n.deleted).length
  const finalState = useMemo(()=>timeline.atSequence(bundle.operations.length),[timeline,bundle])
  const liveFiles = Object.values(finalState.nodes).filter(n=>n.kind==='file' && !n.deleted)
  const changedFiles = liveFiles.filter(n=>!bundle.initial.nodes[n.id] || n.versionIds.length>bundle.initial.nodes[n.id].versionIds.length)
  const finalFiles = bundle.presentation.featuredNodeIds?.map(id=>finalState.nodes[id]) ?? (changedFiles.length ? changedFiles : liveFiles).slice(0,3)
  timeRef.current = time
  useEffect(()=>{
    if (!playing) return
    let raf=0,last=performance.now()
    const tick=(now:number)=>{ const next=Math.min(duration,timeRef.current+(now-last)*speed); last=now; timeRef.current=next; setTime(next); if(next>=duration)setPlaying(false); else raf=requestAnimationFrame(tick) }
    raf=requestAnimationFrame(tick); return ()=>cancelAnimationFrame(raf)
  },[playing,duration,speed])
  useEffect(()=>{ if(!notice)return; const timer=setTimeout(()=>setNotice(''),4800); return()=>clearTimeout(timer) },[notice])
  const seek=(next:number)=>{ const at=Math.max(0,Math.min(duration,next)); setPlaying(false); setManualViewer(undefined); setManualCamera(null); setTypingFrom(typingCheckpoint(at,timeline.atSource(sourceAt(segments,at)).messages)); setTime(at) }
  const play=()=>{ if(!embedded && !playing && time===0)player.current?.scrollIntoView({behavior:'smooth',block:'center'}); setManualViewer(undefined); setManualCamera(null); if(time>=duration){setTime(0);setTypingFrom(typingCheckpoint(0,bundle.initial.messages))}; setPlaying(p=>!p) }
  useEffect(()=>{
    const keyboard=(event:KeyboardEvent)=>{
      if((event.target as HTMLElement).closest('input,textarea,select,button,[role="dialog"]'))return
      if(event.code==='Space'){event.preventDefault();play()}
      if(event.key==='ArrowRight'){event.preventDefault();seek(timeRef.current+2000)}
      if(event.key==='ArrowLeft'){event.preventDefault();seek(timeRef.current-2000)}
      if(event.key==='Escape'){if(showEmbed)setShowEmbed(false);else if(showPacing)setShowPacing(false);else if(viewer){setPlaying(false);setManualViewer(null)}}
    }; window.addEventListener('keydown',keyboard);return()=>window.removeEventListener('keydown',keyboard)
  })
  useEffect(()=>{
    const receive=(event:MessageEvent)=>{
      if(!embedded || event.source!==window.parent || event.origin!==location.origin || event.data?.channel!=='canvas-replay/v1')return
      if(event.data.action==='pause')setPlaying(false)
      if(event.data.action==='play'){setManualViewer(undefined);setManualCamera(null);setPlaying(true)}
      if(event.data.action==='seek' && Number.isFinite(event.data.time))seek(event.data.time)
    };window.addEventListener('message',receive)
    if(embedded && parent!==window)parent.postMessage({channel:'canvas-replay/v1',event:'ready'},location.origin)
    return()=>window.removeEventListener('message',receive)
  },[duration])
  const inspect=(next:Viewer)=>{setPlaying(false);setManualViewer(next)}
  const cameraAction=(next:ReplayCamera)=>{setPlaying(false);setManualCamera(next)}
  const download=()=>{
    setPlaying(false)
    const url=URL.createObjectURL(new Blob([JSON.stringify({...bundle,presentation:{...bundle.presentation,segments}})],{type:'application/json'}))
    const a=document.createElement('a');a.href=url;a.download=bundleFilename(bundle.id);a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
    setNotice('已导出回放包，包含所有记录的文件版本和素材。')
  }
  const importFile=async(file?:File)=>{
    if(!file)return
    const ticket=++importTicket.current
    setPlaying(false);setLoading(true)
    try{
      if(file.size>MAX_REPLAY_FILE_BYTES)throw new Error('回放包不能超过 96 MB')
      const imported=parseReplay(JSON.parse(await file.text()));await verifyResources(imported.resources)
      if(ticket!==importTicket.current)return
      setTypingFrom(typingCheckpoint(0,imported.initial.messages));setCustomLoaded(true);setBundle(imported);setSegments(withConversationPacing(imported.operations, imported.presentation.segments));setTime(0);setManualViewer(undefined);setManualCamera(null);setNotice('回放包已载入，资源校验通过。')
    }catch(error){if(ticket===importTicket.current)setNotice('导入失败：'+String(error))}
    finally{if(ticket===importTicket.current){setLoading(false);if(fileInput.current)fileInput.current.value=''}}
  }
  const viewFinal=(nodeId:string)=>{if(!finalState.nodes[nodeId]||finalState.nodes[nodeId].deleted)return;setTypingFrom(typingCheckpoint(duration,finalState.messages));setTime(duration);setPlaying(false);setManualViewer(viewerFile(finalState,nodeId));player.current?.scrollIntoView({behavior:'smooth',block:'center'})}
  const embedUrl=new URL(location.pathname,location.origin);embedUrl.searchParams.set('embed','1')
  if(!customLoaded && CASES.some(c=>c.id===bundle.id))embedUrl.searchParams.set('case',bundle.id);else embedUrl.searchParams.set('replay',bundleFilename(bundle.id))
  const embedCode=`<iframe src="${embedUrl.href}" title="素材画布交互回放" width="100%" height="640" style="border:0;border-radius:20px" loading="lazy" allow="fullscreen"></iframe>`
  const resetTyping=(at:number)=>setTypingFrom(typingCheckpoint(at,state.messages))
  return {typingFrom,resetTyping,bundle,customLoaded,resources,finalState,timeline,segments,time,playing,speed,setSpeed,manualCamera,showOps,setShowOps,showEmbed,setShowEmbed,showPacing,setShowPacing,notice,setNotice,loading,copied,setCopied,fileInput,player,duration,state,urls,viewer,camera,chapters,currentChapter,activeSegment,totalFiles,finalFiles,seek,play,inspect,cameraAction,download,importFile,viewFinal,embedCode,embedUrl,setPlaying,setSegments,setTime,setManualViewer,setManualCamera}
}
