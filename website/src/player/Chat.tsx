import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../icons'
import { useChatScrollFollow } from './useChatScrollFollow'
import { buildTypingTracks, typedMessage, presentedText, messageIsVisible, type TypingCheckpoint } from './typewriter'
import type { Operation, TimeSegment, ReplayState } from '../../../src/core/operations'
import { nodePath } from '../../../src/core/operations'
import { parseMediaJob } from '../../../src/core/media'

export function Chat({ state, onOpen, waiting, operations, segments, time, playing, typingFrom }: {
  state: ReplayState; onOpen: (id: string, versionId?: string) => void; waiting: boolean
  operations: Operation[]; segments: TimeSegment[]; time: number; playing: boolean; typingFrom: TypingCheckpoint
}) {
  const tracks = useMemo(() => buildTypingTracks(operations, segments), [operations, segments])
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReducedMotion(preference.matches)
    preference.addEventListener('change', update)
    return () => preference.removeEventListener('change', update)
  }, [])
  const presented = new Map(state.messages.map(message => [message.id,
    reducedMotion ? { text: presentedText(message), typing: false } : typedMessage(message, tracks, time, typingFrom),
  ]))
  const isTyping = [...presented.values()].some(message => message.typing)

  const { scroll, content, following, resume, events } = useChatScrollFollow()
  const visibleMessage = (message: ReplayState['messages'][number]) => reducedMotion || messageIsVisible(message, tracks, time, typingFrom)
  const latestMedia = new Map<string,string>()
  for(const tool of state.tools) {
    const job=tool.id.startsWith('media-job:') || /:media-[0-9a-f]{8}-/.test(tool.id) ? parseMediaJob(tool.detail):null
    if(job)latestMedia.set(job.jobId,tool.id)
  }
  const visibleTools=state.tools.filter(tool=>{const job=tool.id.startsWith('media-job:') || /:media-[0-9a-f]{8}-/.test(tool.id)?parseMediaJob(tool.detail):null;return !job || latestMedia.get(job.jobId)===tool.id})
  const orderedItems = [...state.messages.map(value => ({ kind: 'message' as const, value, sequence: value.createdSequence ?? 0 })), ...visibleTools.map(value => ({ kind: 'tool' as const, value, sequence: value.createdSequence ?? 0 }))].sort((a, b) => a.sequence - b.sequence)
  // Later chat activity waits for the current input/reply. Source OPs and
  // canvas playback keep their original time; only chat presentation is queued.
  const pendingIndex = orderedItems.findIndex(item => item.kind === 'message' && (!visibleMessage(item.value) || presented.get(item.value.id)?.typing))
  const frontier = pendingIndex < 0 ? null : orderedItems[pendingIndex]
  const items = pendingIndex < 0 ? orderedItems : orderedItems.slice(0, pendingIndex + (frontier?.kind === 'message' && visibleMessage(frontier.value) ? 1 : 0))
  const session = Object.values(state.sessions)[0]
  const refs = (ids: string[], versions?: Record<string, string>) => ids.length > 0 && <div className="chat-references">{ids.map(id => <button key={id} disabled={!state.nodes[id] || state.nodes[id].deleted} onClick={() => onOpen(id, versions?.[id])}><Icon name={state.nodes[id]?.kind === 'directory' ? 'folder' : state.nodes[id]?.name.endsWith('.csv') ? 'table' : 'file'} size={12} />{state.nodes[id]?.name ?? id}</button>)}</div>
  const messageBody = (message:ReplayState['messages'][number]) => {
    if(message.role==='user' && message.text.length>700) return <details className="chat-long-request"><summary><span className="typing-readable">{presentedText(message)}</span><span aria-hidden="true" data-typed-text="user">{presented.get(message.id)?.text}{presented.get(message.id)?.typing ? <i className={'typing-caret'+(playing?'':' is-paused')}/> : '…'}</span><span className="request-expand">展开完整需求</span></summary><p>{message.text}</p></details>
    return <p className="typed-message"><span className="typing-readable">{message.text}</span><span aria-hidden="true" data-typed-text={message.role}>{presented.get(message.id)?.text}{presented.get(message.id)?.typing && <i className={'typing-caret'+(playing?'':' is-paused')}/>}</span></p>
  }
  const toolBody = (tool:ReplayState['tools'][number]) => {
    if(/media_job_status(?:（恢复）)?$/.test(tool.title)) return null
    const job=tool.id.startsWith('media-job:') || /:media-[0-9a-f]{8}-/.test(tool.id) ? parseMediaJob(tool.detail):null
    if(job){
      const file=Object.values(state.nodes).find(n=>!n.deleted && n.kind==='file' && nodePath(state,n.id)===job.outputPath)
      const active=['preparing','submitted','running'].includes(job.state)
      return <section key={tool.id} className={'replay-media-job '+job.state}><header><Icon name={job.kind==='image'?'image':'film'} size={17}/><strong>{job.kind==='image'?'Nano Banana 2':'Seedance 2.0'}</strong></header><p>{job.phase}</p>{active && <div className="replay-media-progress" role="progressbar" aria-label={job.phase}><i/></div>}<button disabled={!file} onClick={()=>file && onOpen(file.id)}><Icon name="file" size={12}/>{job.outputPath}</button>{job.error && <small>{job.error}</small>}</section>
    }
    return <details key={tool.id} className={'chat-tool '+tool.status}><summary><span>{tool.status==='running'?<i className="spinner"/>:<Icon name="check" size={12}/>}</span><b>{tool.title}</b><Icon name="chevron" size={10}/></summary><p>{tool.detail}</p>{refs(tool.references,tool.referenceVersions)}</details>
  }
  return <aside className="chat-panel"><header><span className="agent-symbol"><Icon name="spark" size={20} /></span><div><strong>创作助手</strong><small>{session?.provider ?? '示例 Agent'}<i />{session?.status === 'running' ? '创作中' : session?.status === 'completed' ? '交付完成' : '等待想法'}</small></div><span className="chat-local">本地项目</span></header><div className="chat-scroll-region"><div className="chat-scroll" ref={scroll} tabIndex={0} aria-label="Agent 对话内容" data-following={following} {...events}><div className="chat-scroll-content" ref={content}>
    {!items.length && <div className="chat-welcome"><Icon name="spark" size={24} /><h3>从一句想法开始。</h3><p>Agent 在这里创作，<br/>成果在画布里生长。</p><span>点击播放，跟随一次创作。</span></div>}
    {items.map(item => item.kind === 'message' ? <article key={item.value.id} data-message-id={item.value.id} className={'chat-message ' + item.value.role}><div className="chat-author">{item.value.role === 'user' ? <><span className="director-avatar">导</span>创作者</> : <><Icon name="spark" size={13} />Agent</>}</div>{messageBody(item.value)}{refs(item.value.references, item.value.referenceVersions)}</article> : toolBody(item.value))}
    {waiting && <div className="wait-indicator"><span /><span /><span /><small>生成等待已加速</small></div>}
    {session?.status === 'completed' && !isTyping && <div className="chat-done"><Icon name="check" size={12} />{session.activity}</div>}
  </div></div>{!following && <button className="chat-follow-latest" onClick={resume}><Icon name="arrow" size={13}/>回到最新</button>}</div><footer><div className="replay-composer"><Icon name="spark" size={14} /><span>正在回放这次创作</span><kbd>SPACE</kbd></div><small><i />聊天与画布，是同一个创作现场</small></footer></aside>
}
