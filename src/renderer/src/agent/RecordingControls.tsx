import { useEffect, useState } from 'react'
import type { RecordingStatus } from '@core/canvasScene'
import { engine } from '../App'
import { useUi } from '../ui/store'
import { toast } from '../ui/ops'
import { useAgent } from './store'

export function RecordingControls() {
  const [status,setStatus] = useState<RecordingStatus>({ active:false,operations:0,warnings:[] })
  const [busy,setBusy] = useState(false)
  useEffect(() => {
    let alive = true, pending = false
    const tick = async () => {
      if (pending) return
      pending = true
      try {
        const next = await window.desktop.recording.status()
        if (!alive) return
        setStatus(next)
        if (next.active) {
          const scene = engine?.captureScene(), ui = useUi.getState()
          if (scene) await window.desktop.recording.scene(scene, ui.preview?.files[ui.preview.index]?.path ?? ui.codeFocus?.path ?? null)
        }
      } catch { /* Closing/reloading the window must not spawn unhandled promises. */ }
      finally { pending = false }
    }
    void tick(); const timer = setInterval(() => void tick(),400)
    return () => { alive = false; clearInterval(timer) }
  },[])
  const toggle = async () => {
    setBusy(true)
    try {
      if (status.active || status.error && !status.path) {
        const scene = engine?.captureScene(), ui = useUi.getState()
        if (scene) await window.desktop.recording.scene(scene, ui.preview?.files[ui.preview.index]?.path ?? ui.codeFocus?.path ?? null)
        const result = await window.desktop.recording.stop(); setStatus(result.status)
        toast('录制已保存，可以导出到官网回放')
      } else {
        const agent = useAgent.getState(), ui = useUi.getState()
        const session = agent.sessions.find(s => s.id === agent.activeId)
        const cwd = session?.cwd ?? agent.pendingDirectory ?? ui.root?.path
        if (!cwd) return
        if (ui.root?.path !== cwd) {
          const root = await window.desktop.setRoot(cwd)
          if (!root) throw new Error('无法打开录制目录')
          ui.set({root,preview:null}); engine?.setRoot(root)
        }
        setStatus(await window.desktop.recording.start(cwd,session?.id))
        const scene = engine?.captureScene(); if (scene) await window.desktop.recording.scene(scene)
      }
    } catch (error) { toast(String(error),{kind:'bad'}) }
    finally { setBusy(false) }
  }
  const resume=async()=>{
    setBusy(true)
    try{const agent=useAgent.getState(),ui=useUi.getState(),session=agent.sessions.find(s=>s.id===agent.activeId);const cwd=session?.cwd??agent.pendingDirectory??ui.root?.path;if(!cwd)return
      const next=await window.desktop.recording.resume(cwd,session?.id);if(next)setStatus(next)
    }catch(error){toast(String(error),{kind:'bad'})}finally{setBusy(false)}
  }
  return <div className="recording-controls">
    <button disabled={busy} className={status.active ? 'is-recording' : ''} onClick={() => void toggle()} title={status.root ?? '记录当前会话的文件、消息和真实画布'}>{status.active ? '● 结束录制' : status.error&&!status.path?'保存已录内容':'○ 录制创作'}</button>
    {!status.active && <button disabled={busy} onClick={()=>void resume()}>继续已有录制</button>}
    {status.active && <span>{status.operations} 个事件</span>}
    {!status.active && status.path && <button onClick={() => void window.desktop.recording.export().then(path => path && toast('已导出回放包')).catch(error => toast(String(error),{kind:'bad'}))}>导出回放</button>}
    {status.error && <span role="alert" title={status.error}>录制异常：{status.error}</span>}
    {!!status.warnings.length && <span title={status.warnings.join('\n')}>{status.warnings.length} 项未打包</span>}
  </div>
}
