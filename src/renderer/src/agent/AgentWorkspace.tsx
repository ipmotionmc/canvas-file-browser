import { useEffect, useRef, useState } from 'react'
import { agentBusy, AGENT_LABELS, type AgentAnswer, type AgentMessage, type AgentRequest, type AgentSession } from '@core/agent'
import { engine } from '../App'
import { Icon } from '../ui/Icon'
import { useUi } from '../ui/store'
import { jumpToPath, toast } from '../ui/ops'
import { referenceEntry, selectAgentSession, viewAgentFile } from './actions'
import { RecordingControls } from './RecordingControls'
import { useAgent } from './store'
import { parseMediaJob } from '@core/media'
import { MediaJobCard } from './MediaJobCard'

const basename = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path
const statusText: Record<AgentSession['status'], string> = { idle: '准备就绪', starting: '正在连接', running: '进行中', waiting: '等你确认', completed: '已完成', stopped: '已停止', failed: '未完成' }

export function WorkspaceControls() {
  const view = useAgent(s => s.view), setView = useAgent(s => s.setView), drawer = useAgent(s => s.drawer)
  const busy = useAgent(s => s.sessions.filter(session => agentBusy(session.status)).length)
  return <><button className={'agent-session-toggle' + (drawer ? ' active' : '')} title="会话列表" aria-label="Agent 会话列表" onClick={() => useAgent.getState().setDrawer(!drawer)}><Icon name="chat" size={16} /><span>会话</span>{busy > 0 && <i>{busy}</i>}</button><nav className="workspace-switch" aria-label="工作区布局">{(['canvas', 'split', 'conversation'] as const).map(mode => <button key={mode} aria-pressed={view === mode} className={view === mode ? 'active' : ''} onClick={() => { engine?.closeReader(); setView(mode) }} title={{ canvas: '完整画布', split: '画布与 Agent 侧栏', conversation: '完整对话' }[mode]}><Icon name={mode === 'canvas' ? 'map' : mode === 'split' ? 'sidebar' : 'chat'} size={14} /><span>{{ canvas: '画布', split: '侧栏', conversation: '对话' }[mode]}</span></button>)}</nav></>
}

function AgentMark({ provider }: { provider: string }) { return <span className={'agent-mark ' + provider}>{provider === 'claude' ? '✳' : 'C'}</span> }

export function AgentWorkspace() {
  const state = useAgent(), root = useUi(s => s.root), selected = useUi(s => s.selected), navigation = useUi(s => s.navigation)
  const session = state.sessions.find(s => s.id === state.activeId)
  const provider = session?.provider ?? state.provider
  const draft = state.drafts[state.activeId ?? 'new'] ?? { text: '', references: [] }
  const cwd = session?.cwd ?? state.pendingDirectory ?? root?.path ?? null
  const busy = !!session && agentBusy(session.status)
  const install = state.installations.find(i => i.provider === provider)
  const textRef = useRef<HTMLTextAreaElement>(null), messagesRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLElement>(null)
  const following = useRef(true)
  const [detecting, setDetecting] = useState(false)
  const [stopping, setStopping] = useState(false)
  useEffect(() => {
    const dock = dockRef.current
    if (!dock) return
    const observer = new ResizeObserver(() => {
      dock.closest<HTMLElement>('.workspace-root')?.style.setProperty('--agent-dock-height', `${dock.offsetHeight}px`)
      if (engine) engine.bottomInset = state.view === 'canvas' ? dock.offsetHeight + 12 : 0
    })
    observer.observe(dock)
    return () => observer.disconnect()
  }, [state.view])

  useEffect(() => {
    const input = textRef.current
    if (input) { input.style.height = 'auto'; input.style.height = Math.min(140, Math.max(42, input.scrollHeight)) + 'px' }
  }, [draft.text, state.view, state.sidebarWidth])
  useEffect(() => { following.current = true }, [session?.id, state.view])
  useEffect(() => { if (following.current && messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight }, [session, state.view])
  useEffect(() => { if (!busy) setStopping(false) }, [busy])
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'j') { event.preventDefault(); const s = useAgent.getState(); engine?.closeReader(); s.setView(s.view === 'conversation' ? 'canvas' : 'conversation') }
      if (event.key === 'Escape' && useAgent.getState().drawer) useAgent.getState().setDrawer(false)
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [])
  const send = () => { following.current = true; void state.send(cwd) }
  const stop = async () => {
    if (!session || stopping) return
    setStopping(true)
    try { await window.desktop.agent.stop(session.id) } catch (error) { setStopping(false); toast(String(error), { kind: 'bad' }) }
  }
  const pickDirectory = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (session || !root) { if (cwd) void jumpToPath(cwd); return }
    const rect = event.currentTarget.getBoundingClientRect()
    const id = await window.desktop.popupMenu([
      { id: 'root', label: `画布根目录：${root.name}` },
      { id: 'current', label: `当前浏览目录：${navigation.dir?.name ?? root.name}`, enabled: !!navigation.dir },
      ...(selected?.kind === 'dir' ? [{ id: 'selected', label: `选中文件夹：${selected.name}` }] : []),
    ], rect.left, rect.top)
    if (id) state.setDirectory(id === 'root' ? root.path : id === 'current' ? navigation.dir?.path ?? root.path : selected!.path)
  }
  const resize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const resizeMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    state.setWidth(Math.max(300, Math.min(560, window.innerWidth - 290, window.innerWidth - event.clientX)))
  }

  return <>
    {state.view === 'split' && <div className="agent-resizer" role="separator" aria-label="调整 Agent 侧栏宽度" aria-orientation="vertical" aria-valuemin={300} aria-valuemax={560} aria-valuenow={state.sidebarWidth} tabIndex={0} onPointerDown={resize} onPointerMove={resizeMove} onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); state.setWidth(Math.max(300, Math.min(560, window.innerWidth - 290, state.sidebarWidth + (event.key === 'ArrowLeft' ? 20 : -20)))) } }} />}
    <section className="agent-panel" aria-label="Agent 对话" hidden={state.view === 'canvas'}>
      <header className="agent-panel-heading"><div><span className="agent-eyebrow">LOCAL AGENT WORKSPACE</span><h2>{session?.title ?? '从一个想法开始'}</h2><button className="agent-environment" title={cwd ?? '请先打开文件夹'} onClick={() => { if (cwd) void jumpToPath(cwd) }}><Icon name="folder" size={13} /><span>{cwd ? basename(cwd) : '选择工作目录'} · {session ? '会话工作目录' : '本地文件'}</span></button></div><div className="agent-heading-actions">{state.view === 'split' && <button className="icon-btn" aria-label="展开完整对话" onClick={() => state.setView('conversation')}><Icon name="open" size={14} /></button>}<button className="icon-btn" aria-label="收起 Agent 对话" onClick={() => state.setView('canvas')}><Icon name="close" size={14} /></button></div></header>
      <div className="agent-messages" ref={messagesRef} onScroll={event => { const el = event.currentTarget; following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90 }}>
        {!session?.messages.length && <div className="agent-welcome"><div className="agent-welcome-symbol"><Icon name="spark" size={25} /></div><h3>想法交给 Agent，<br/>成果留在文件里。</h3><p>写脚本、拆分镜、整理素材、生成代码。<br/>选中画布里的文件，就能接着创作。</p><div className="agent-suggestions">{['帮我写一份 60 秒的软件宣传脚本，保存为 Markdown，并生成分镜表 CSV。', '查看我引用的资料，整理成一份创作大纲，保存到当前工作目录。', '帮我写一个 Python 脚本，列出当前目录的文件信息并导出 CSV；先保存代码，不执行。'].map((text, i) => <button key={text} onClick={() => { state.draft(text); textRef.current?.focus() }}><Icon name={i === 0 ? 'file' : i === 1 ? 'folder' : 'path'} size={15} /><span>{['写宣传脚本与分镜表', '根据资料整理创作大纲', '写一个文件整理脚本'][i]}</span><Icon name="chevron" size={12} /></button>)}</div></div>}
        {session?.messages.map(message => <Message key={message.id} message={message} provider={session.provider} cwd={session.cwd} />)}
        {busy && <div className={'agent-running ' + (session?.status === 'waiting' ? 'waiting' : '')}><span className="agent-spinner" /><span>{session?.activity}</span><button disabled={stopping} onClick={() => void stop()}>{stopping ? '正在停止' : '停止'}</button></div>}
        {session?.requests.map(request => <RequestCard key={request.id} request={request} sessionId={session.id} />)}
        {session?.error && <div className="agent-error" role="alert"><strong>任务未完成</strong><p>{session.error}</p><small>可修改要求后重试；已写入的文件会保留。</small></div>}
        {session && !busy && session.changes.length > 0 && <Deliveries session={session} />}
        {session && !busy && session.messages.length > 0 && <div className="agent-turn-state">{statusText[session.status]}{session.status === 'completed' && !session.changes.length ? ' · 本轮未检测到文件变化' : ''}</div>}
      </div>
    </section>

    <section className="agent-dock" aria-label="Agent 输入区" ref={dockRef}>
      {state.view === 'canvas' && <div className={'agent-activity ' + (busy ? 'busy' : '')}><button onClick={() => state.setView('split')}><span className={busy ? 'agent-spinner' : 'agent-status-dot'} /><span>{session?.activity ?? '让 Agent 帮你创作，成果直接回到画布'}</span><Icon name="chevron" size={12} /></button>{!!session?.changes.length && !busy && <button onClick={() => { state.setView('split'); const file = session.changes.find(file => file.kind !== 'deleted'); if (file) void viewAgentFile(file) }}>查看成果 <b>{session.changes.length}</b></button>}</div>}
      <div className="agent-composer">
        <RecordingControls />
        <div className="agent-context"><button disabled={!cwd || busy} title="将图片真正传给 Agent" onClick={() => { if (cwd) void window.desktop.agent.pickImages(cwd).then(files => files.forEach(file => state.reference(file))).catch(error => toast(String(error), { kind:'bad' })) }}>添加图片</button><button className="agent-cwd" title={cwd ?? '先打开一个文件夹'} onClick={event => void pickDirectory(event)}><Icon name="folder" size={13} /><span>{cwd ? basename(cwd) : '未选择目录'}</span>{!session && <Icon name="down" size={10} />}</button><div className="agent-reference-list">{draft.references.map(file => <span key={file.path} className="agent-reference" title={file.path}><Icon name={file.kind === 'dir' ? 'folder' : 'file'} size={11} /><span>{file.name}</span><button aria-label={`移除引用 ${file.name}`} onClick={() => state.removeReference(file.path)}><Icon name="close" size={10} /></button></span>)}</div><button className="icon-btn" aria-label="引用画布中选中的文件" title={selected ? `引用 ${selected.name}` : '先选中一个文件或文件夹'} disabled={!selected} onClick={() => selected && referenceEntry(selected)}><Icon name="plus" size={14} /></button></div>
        <form onSubmit={event => { event.preventDefault(); if (!busy) send() }}><textarea ref={textRef} id="agent-prompt" aria-label="给 Agent 的任务" value={draft.text} placeholder={cwd ? '描述想做什么，或者引用一个文件…' : '先打开文件夹，再开始创作…'} maxLength={100000} onChange={event => state.draft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!busy) send() } }} rows={2} /><button className={'agent-send' + (busy ? ' stop' : '')} type={busy ? 'button' : 'submit'} disabled={busy ? stopping : !draft.text.trim() || !cwd || !state.loaded || state.sending || !install?.available} title={busy ? '停止任务' : '发送任务 · Enter'} aria-label={busy ? '停止 Agent 任务' : '发送给 Agent'} onClick={busy ? () => void stop() : undefined}>{busy ? <span /> : <Icon name="up" size={18} />}</button></form>
        <div className="agent-composer-footer"><div className="agent-provider"><AgentMark provider={provider} /><select aria-label="选择 Agent" disabled={!!session || state.sending} value={provider} title={session ? 'Agent 已绑定会话；新建会话可选择其他 Agent' : '使用本机已安装的 Agent'} onChange={event => state.setProvider(event.target.value as 'codex' | 'claude')}>{(['codex', 'claude'] as const).map(p => <option key={p} value={p}>{AGENT_LABELS[p]}</option>)}</select></div><span className={'agent-local-state' + (install?.available ? '' : ' unavailable')} title={install?.version ?? install?.error}>{state.loaded ? install?.available ? '本机 CLI' : '未检测到' : '检测中…'}</span><button className="agent-expand" onClick={() => state.setView(state.view === 'conversation' ? 'canvas' : 'conversation')}><Icon name="chat" size={12} />{state.view === 'conversation' ? '回到画布' : '完整对话'}</button></div>
        {state.loaded && !install?.available && <div className="agent-install-state"><span>请在终端安装并登录 {AGENT_LABELS[provider]}。</span><button disabled={detecting} onClick={async () => { setDetecting(true); await state.refreshInstallations(); setDetecting(false) }}>{detecting ? '检测中…' : '重新检测'}</button></div>}
        {state.error && <div className="agent-inline-error" role="alert"><span>{state.error}</span><button aria-label="关闭错误提示" onClick={state.clearError}><Icon name="close" size={12} /></button></div>}
      </div>
      <div className="agent-cwd-caption" title={cwd ?? ''}>{cwd ? `工作目录：${cwd}` : '目录就是创作的环境'}</div>
    </section>

    {state.drawer && <><button className="agent-drawer-scrim" aria-label="关闭会话列表" onClick={() => state.setDrawer(false)} /><aside className="agent-session-drawer" aria-label="会话列表"><header><h2>会话</h2><button className="icon-btn" aria-label="收起会话列表" onClick={() => state.setDrawer(false)}><Icon name="close" size={16} /></button></header><button className="agent-new-session" onClick={() => { state.select(null); if (state.view === 'canvas') state.setView('split'); textRef.current?.focus() }}><Icon name="plus" size={16} />新建会话<span>选择目录与 Agent</span></button><div className="agent-sessions">{!state.sessions.length && <p>你的创作会话会保存在这里。</p>}{state.sessions.map(s => <button className={s.id === state.activeId ? 'active' : ''} key={s.id} onClick={() => void selectAgentSession(s)}><div><AgentMark provider={s.provider} /><strong>{s.title}</strong></div><small title={s.cwd}>{basename(s.cwd)}<span className={agentBusy(s.status) ? 'is-busy' : ''}>{statusText[s.status]}</span></small></button>)}</div><footer>本地保存会话 · 原生文件交付</footer></aside></>}
  </>
}

function Message({ message, provider, cwd }: { message: AgentMessage; provider: string; cwd: string }) {
  if (message.role==='tool' && (message.title==='media_job_status' || message.title?.endsWith('__media_job_status'))) return null
  const media=message.role==='tool' && (message.id.startsWith('media-job:') || /:media-[0-9a-f]{8}-/.test(message.id)) ? parseMediaJob(message.text):null
  if (media) return <MediaJobCard job={media} cwd={cwd}/>
  if (message.role === 'tool') return <details className={'agent-tool ' + message.state}><summary><Icon name={message.state === 'failed' ? 'close' : message.state === 'completed' ? 'check' : 'clock'} size={13} /><span>{message.title}</span><small>{message.state === 'running' ? '进行中' : message.state === 'failed' ? '未完成' : '完成'}</small><Icon name="down" size={12} /></summary><pre>{message.text}</pre></details>
  return <article className={'agent-message ' + message.role}>{message.role === 'assistant' && <div className="agent-message-author"><AgentMark provider={provider} />{AGENT_LABELS[provider as 'codex' | 'claude']}</div>}{message.references && message.references.length > 0 && <div className="agent-message-references">{message.references.map(file => <span key={file.path} title={file.path}><Icon name={file.kind === 'dir' ? 'folder' : 'file'} size={11} />{file.name}</span>)}</div>}<MessageText text={message.text} cwd={cwd} /></article>
}

/** Text remains escaped by React; code fences get their own copyable block. */
function MessageText({ text, cwd }: { text: string; cwd: string }) {
  const inline = (line: string) => line.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|`[^`]+`)/g).map((piece, col) => {
    if (piece.startsWith('**')) return <strong key={col}>{piece.slice(2, -2)}</strong>
    if (piece.startsWith('`')) return <code key={col}>{piece.slice(1, -1)}</code>
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(piece)
    if (!link) return piece
    const target = link[2].replace(/^<|>$/g, '').replace(/:\d+(?::\d+)?$/, ''), base = cwd.replace(/\\/g, '/').replace(/\/$/, '')
    const normalized = target.replace(/\\/g, '/')
    const path = normalized.startsWith(base + '/') ? normalized : !/^(\/|[a-z]+:)/i.test(normalized) ? base + '/' + normalized.replace(/^\.\//, '') : null
    if (!path || path.split('/').includes('..')) return <span key={col}>{link[1]}</span>
    return <button className="agent-file-link" key={col} title={path} onClick={() => void viewAgentFile({ path, name: basename(path), kind: 'modified' })}><Icon name="file" size={12} />{link[1]}</button>
  })
  return <div className="agent-message-text">{text.split(/(```[\s\S]*?```)/g).map((part, index) => part.startsWith('```') ? <pre key={index}><code>{part.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')}</code></pre> : <div key={index}>{part.split('\n').map((line, row) => /^#{1,4} /.test(line) ? <strong className="agent-text-heading" key={row}>{inline(line.replace(/^#+ /, ''))}</strong> : <span key={row}>{inline(line)}{row < part.split('\n').length - 1 && <br />}</span>)}</div>)}</div>
}

function Deliveries({ session }: { session: AgentSession }) {
  return <section className="agent-deliveries"><header><span><Icon name="folder" size={14} />本轮目录变化</span><b>{session.changes.length} 项</b></header><div>{session.changes.map(file => <button key={file.path} title={file.path} disabled={file.kind === 'deleted'} onClick={() => void viewAgentFile(file)}><span className={'agent-change-kind ' + file.kind}>{{ added: '+', modified: '↻', deleted: '−' }[file.kind]}</span><span>{file.path.startsWith(session.cwd) ? file.path.slice(session.cwd.length + 1) : file.name}</span><Icon name="chevron" size={12} /></button>)}</div><footer>{session.changesNote ?? '点击文件，在画布中定位。包含任务期间发生的目录变化。'}</footer></section>
}

function RequestCard({ request, sessionId }: { request: AgentRequest; sessionId: string }) {
  const [answers, setAnswers] = useState<Record<string, string[]>>({}), [sending, setSending] = useState(false), [error, setError] = useState('')
  const respond = async (approved: boolean) => {
    setSending(true); setError('')
    try { await window.desktop.agent.answer(sessionId, request.id, { approved, answers } satisfies AgentAnswer) }
    catch (error) { setError(String(error)); setSending(false) }
  }
  return <section className="agent-request" role="group" aria-label={request.title}><h3>{request.title}</h3>{request.detail && <pre>{request.detail}</pre>}{request.questions?.map(question => <div className="agent-question" key={question.id}><label htmlFor={'question-' + question.id}>{question.question}</label>{question.options && <div>{question.options.map(option => <button className={answers[question.id]?.includes(option) ? 'selected' : ''} key={option} onClick={() => setAnswers(current => ({ ...current, [question.id]: question.multiple ? current[question.id]?.includes(option) ? current[question.id].filter(a => a !== option) : [...current[question.id] ?? [], option] : [option] }))}>{option}</button>)}</div>}<input id={'question-' + question.id} type={question.secret ? 'password' : 'text'} placeholder="也可以直接填写" value={(answers[question.id] ?? []).join('、')} onChange={event => setAnswers(current => ({ ...current, [question.id]: [event.target.value] }))} /></div>)}{error && <p className="agent-request-error">{error}</p>}<div className="agent-request-actions"><button disabled={sending} onClick={() => void respond(false)}>{request.kind === 'approval' ? '拒绝' : '跳过'}</button><button className="primary" disabled={sending} onClick={() => void respond(true)}>{request.kind === 'approval' ? '允许这一次' : '提交回答'}</button></div></section>
}

export function AgentCanvasReview() {
  const reviewing = useAgent(s => s.reviewing)
  if (!reviewing) return null
  return <div className="agent-canvas-review"><span><Icon name="spark" size={14} />正在查看 Agent 交付</span><button onClick={() => { engine?.endDeliveryReview(); useAgent.getState().setReviewing(false) }}>回到刚才的位置 <Icon name="close" size={12} /></button></div>
}
