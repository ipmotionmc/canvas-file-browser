import { LowAccount } from '../usage/UsageEntry'
import { CompactNotice, ContextMeter } from '../usage/ContextMeter'
import { PromptQueue } from './PromptQueue'
import { ApprovalPicker } from './ApprovalPicker'
import { AgentPicker } from './AgentPicker'
import { recordingMenu } from '../recording/RecordingControls'
import type { RecordingController } from '../recording/controller'
import type { MenuItem } from '@core/types'
import { useT } from '../preferences/i18n'
import { showPopup } from '../ui/CanvasMenu'
import { ArrowUp, Folder, ListEnd, Plus, PanelLeftClose, PanelsTopLeft, ChevronLeft, Rows3, Shapes, LayoutGrid } from 'lucide-react'
import { UserMessage } from './UserMessage'
import { AgentFailure } from './AgentFailure'
import { useEarlierRows } from './earlierRows'
import { same } from './same'
import { runningStepShown, sessionTimeline, type TimelineRow } from './timeline'
import { readySkill } from '../workbench/skillCatalog'
import { useComposerPicker } from './ComposerPicker'
import { replaceSuggestion } from './composerSuggestions'
import { PromptMentions } from './PromptMentions'
import { mentionKey, outOfMention } from './mentionKeys'
import { DraftImage, referenceImage } from './PromptImages'
import { clipboardImages, pastedImages } from './pastedImages'
import { Deliveries, FileMark } from './AgentFiles'
import { Elapsed, ToolSteps } from './ToolSteps'
import './timeline.css'
import './composer.css'
import { selectedShot, type SequenceSelection } from './sequenceLinks'
import { WorkspaceStep } from './WorkspaceStep'
import { AgentMarkdown } from './AgentMarkdown'
import { ImageGallery } from './ImageGallery'
import { workspaceImage } from './workspaceImage'
import { assetUrl, host, native, phone } from '../sources/runtime'
import { pickFiles, photoTypes } from '../sources/phone'
import { openProjectPath } from '../ui/ops'
import { ProjectTasks } from '../workbench/ProjectTasks'
import { goBack, isMobile, useMobile } from '../mobile/nav'
import { showCanvas } from '../mobile/pages'
import { memo, useEffect, useRef, useState, type RefObject } from 'react'
import { AnsweredCard, QuestionPanel } from './QuestionPanel'
import { agentBusy, mentioned, mentionParts, AGENT_LABELS, type AgentAnswer, type AgentReference, type AgentMessage, type AgentRequest, type AgentSession } from '@core/agent'
import { engine } from '../App'
import { Icon } from '../ui/Icon'
import { useUi, workspaceReference } from '../ui/store'
import { jumpToPath, toast } from '../ui/ops'
import { ProjectChange } from '../projects/ProjectChange'
import { useProjectKind } from '../projects/store'
import { useWritten } from '../projects/written'
import { dropContext, shownContext, useProjectTabs } from '../projects/tabs'
import { mentionReferences, previewAgentFile, referenceEntry, viewAgentFile } from './actions'
import { draftKey, readConversation, useAgent } from './store'
import { MediaJobCard } from './MediaJobCard'
import { CodexInstall } from './CodexInstall'

const basename = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) ?? path
/** The prompt grows with its text through `field-sizing`. Older phones do not know it. */
const sizesItself = CSS.supports('field-sizing', 'content')
const statusText: Record<AgentSession['status'], string> = { idle: '准备就绪', starting: '正在连接', running: '进行中', waiting: '等你确认', completed: '已完成', stopped: '已停止', failed: '未完成' }

function AgentMark({ provider }: { provider: string }) { return <span className={'agent-mark ' + provider}>{provider === 'claude' ? '✳' : 'C'}</span> }

export function AgentWorkspace({ tools, recording }: { tools?: React.ReactNode; recording?: RecordingController }) {
  const tr = useT()
  const state = useAgent(), root = useUi(s => s.root), selected = useUi(s => s.selected)
  const reference = useUi(workspaceReference)
  const { kind } = useProjectKind(root?.path), { plugin: written } = useWritten(root)
  /** What an empty conversation is about, where that is not files. */
  const about = kind ? { line: tr('成果留在{name}里。').replace('{name}', kind.title), examples: kind.examples ?? [] } : written && { line: tr('改到顺手为止。'), examples: [tr('字再大一点，按钮离得远一些'), tr('格子里显示得再短一点'), tr('让这一列可以自己设置选项')] }
  const covered = useUi(s => !!s.preview || s.browser === 'visible'), page = useProjectTabs()
  const context = page.root === root?.path ? shownContext(page, covered).filter(c => c.label) : []
  const session = state.sessions.find(s => s.id === state.activeId)
  const [unread, setUnread] = useState('')
  const read = (id: string) => { setUnread(''); readConversation(id)?.catch(error => setUnread(error instanceof Error ? error.message : String(error))) }
  useEffect(() => { if (phone && session?.id) read(session.id) }, [session?.id])
  const mobile = useMobile()
  const foreign = phone && !!session && session.projectRoot !== root?.path
  const feed = session && sessionTimeline(session)
  const canvasVisible = useUi(s => s.mode === 'canvas' && !s.preview && s.browser !== 'visible' && !s.multiSelection.length)
  const linked = feed && state.view === 'split' && canvasVisible ? selectedShot(feed.shotLinks,selected) : undefined
  const provider = session?.provider ?? state.provider
  const draft = state.drafts[draftKey(state)] ?? { text: '', references: [] }
  const cwd = session?.cwd ?? state.pendingDirectory ?? root?.path ?? null
  // Files mentioned in the text show there; the row above the input keeps only the rest.
  const inline = mentioned(draft.text, draft.references)
  const detached = draft.references.filter(file => !inline.has(file.path))
  // Attached pictures lead the row as thumbnails, so you can see which ones go with the message.
  const pictures = detached.flatMap(file => { const src = referenceImage(file, cwd); return src ? [{ file, src }] : [] })
  const others = detached.filter(file => !pictures.some(p => p.file === file))
  /** Deleting a file's mention from the text also drops the file from this message. */
  const changeDraft = (text: string) => {
    const kept = mentioned(text, draft.references)
    for (const path of inline) if (!kept.has(path)) state.removeReference(path)
    state.draft(text)
  }
  const busy = !!session && agentBusy(session.status)
  const install = state.installations.find(i => i.provider === provider)
  const refreshCli = async () => {
    setDetecting(true)
    try { await state.refreshInstallations(provider) } finally { setDetecting(false) }
  }
  const textRef = useRef<HTMLTextAreaElement>(null), messagesRef = useRef<HTMLDivElement>(null)
  const picker = useComposerPicker({
    input: textRef, text: draft.text, scope: JSON.stringify([draftKey(state), cwd, state.view]),
    local: { cwd: cwd ?? '', references: draft.references, skill: draft.skill?.title, edit: state.draft },
    apply(query, { skill, file }) {
      if (file) {
        const result = mentionReferences([file], cwd!, query)
        if ('error' in result) { toast(tr(result.error), { kind: 'bad' }); return }
        return result.caret
      }
      const next = replaceSuggestion(draft.text, query, '')
      state.draft(next.text)
      const attach = ({ id, title, instructions } = skill) => state.setSkill({ id, title, instructions })
      if (!skill.ask && skill.scope !== 'library') attach()
      else void readySkill(skill).then(ready => { if (ready) attach(ready); textRef.current?.focus() })
      return next.caret
    },
  })
  const following = useRef(true), scrolled = useRef(0)
  const [detecting, setDetecting] = useState(false)
  const [stopping, setStopping] = useState(false)
  useEffect(() => {
    // Only where the stylesheet cannot do it. Measuring here lays out the whole page for every letter.
    const input = sizesItself ? null : textRef.current
    if (input) { input.style.height = 'auto'; input.style.height = Math.min(140, Math.max(isMobile() ? 28 : 42, input.scrollHeight)) + 'px' }
  }, [draft.text, state.view, state.sidebarWidth])
  useEffect(() => { following.current = true; scrolled.current = 0 }, [session?.id, state.view])
  useEffect(() => { if (following.current && messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight }, [session, state.view])
  // Pictures get their height when they arrive, after the conversation was already at its end.
  useEffect(() => {
    const box = messagesRef.current
    if (!box) return
    const arrived = () => { if (following.current) box.scrollTop = box.scrollHeight }
    box.addEventListener('load', arrived, true)
    return () => box.removeEventListener('load', arrived, true)
  }, [])
  // The keyboard of a phone takes half the height. Whoever was at the latest message stays there.
  useEffect(() => {
    const box = messagesRef.current
    if (!phone || !box) return
    const observer = new ResizeObserver(() => { if (following.current) box.scrollTop = box.scrollHeight })
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { setStopping(false) }, [session?.id, session?.runId])
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'j') { event.preventDefault(); const s = useAgent.getState(); engine?.closeReader(); s.setView(s.view === 'workspace' ? window.innerWidth <= 690 ? 'conversation' : 'split' : 'workspace') }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [])
  const ready = !!draft.text.trim() && !!cwd && state.loaded && !state.sending && !stopping
  const send = (queue = false) => {
    if (!ready || (busy && !queue && !session?.canSteer)) return
    if (!queue) following.current = true
    void state.send(cwd, queue)
    textRef.current?.focus()
  }
  const stop = async () => {
    if (!session || stopping) return
    setStopping(true)
    try { await window.desktop.agent.stop(session.id) } catch (error) { setStopping(false); toast(String(error), { kind: 'bad' }) }
  }
  const revealDirectory = () => {
    if (!cwd) return
    useUi.getState().set({ preview: null })
    state.setView('split')
    void jumpToPath(cwd)
  }
  // Attachments, the working folder and recording share one menu, so the toolbar keeps room for the model.
  const openMore = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const record = recording && recordingMenu(recording, tr)
    const folder = cwd ? basename(cwd) : tr('未选择目录')
    // Read when asked. The canvas moves far too often to follow it here.
    const viewed = useUi.getState().navigation.dir
    const add: MenuItem[] = [
      ...(native || phone ? [{ id: 'images', label: tr(phone ? '添加手机里的照片' : '添加图片'), enabled: !!cwd }] : []),
      ...(reference ? [{ id: 'reference', label: tr('引用') + ' ' + reference.name }] : []),
    ]
    const directory: MenuItem | undefined = kind ? undefined : session || !root
      ? { id: 'reveal', label: tr('定位工作目录') + ' · ' + folder, enabled: !!cwd }
      : { id: 'directory', label: tr('工作目录') + ' · ' + folder, submenu: [
        { id: 'dir:root', label: `工作区根目录：${root.name}` },
        { id: 'dir:current', label: `当前浏览目录：${viewed?.name ?? root.name}`, enabled: !!viewed },
        ...(selected?.kind === 'dir' ? [{ id: 'dir:selected', label: `选中文件夹：${selected.name}` }] : []),
      ] }
    const id = await showPopup([
      ...add, ...(add.length && directory ? [{ type: 'separator' as const }] : []), ...(directory ? [directory] : []),
      ...(record ? [...(add.length || directory ? [{ type: 'separator' as const }] : []), { id: 'recording', label: tr('创作录制与回放'), enabled: !record.busy,
        submenu: record.items.map(item => 'id' in item ? { ...item, id: 'rec:' + item.id } : item) }] : []),
    ], rect.left, rect.top - 6, { above: true })
    if (id === 'images' && phone) { const files = await pickFiles(photoTypes); if (files.length) void pasteImages(files) }
    else if (id === 'images') void pickImages()
    else if (id === 'reference' && reference) { referenceEntry(reference); textRef.current?.focus() }
    else if (id === 'reveal') revealDirectory()
    else if (id?.startsWith('dir:') && root) state.setDirectory(id === 'dir:root' ? root.path : id === 'dir:current' ? viewed?.path ?? root.path : selected!.path)
    else if (id?.startsWith('rec:')) void record?.run(id.slice(4))
  }
  /** A pasted screenshot or copied picture becomes a file in the working folder, attached above the text. */
  const pasteImages = async (files: File[]) => {
    if (!cwd) { toast(tr('先打开文件夹，再开始创作…'), { kind: 'bad' }); return }
    try {
      const error = state.reference(await window.desktop.agent.pasteImages(cwd, await pastedImages(files, window.desktop.filePath)), cwd)
      if (error) toast(tr(error), { kind: 'bad' })
    } catch (error) { toast(tr('图片没有贴上：') + (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), { kind: 'bad' }) }
  }
  const pickImages = async () => {
    if (!cwd) return
    try {
      const error = state.reference(await window.desktop.agent.pickImages(cwd), cwd)
      if (error) toast(tr(error), { kind: 'bad' })
    } catch (error) { toast(String(error), { kind:'bad' }) }
  }

  return <>
    <section className="agent-panel" aria-label={tr('Agent 对话')} hidden={state.view === 'workspace'}>
      <header className="agent-panel-heading">{mobile && <button className="icon-btn phone-back" aria-label={tr('返回')} onClick={goBack}><ChevronLeft /></button>}<div><h2 title={session?.title}>{session?.title ?? tr('新建会话')}</h2>{mobile && <small>{basename(session?.projectRoot ?? root?.path ?? '')}</small>}</div><div className="agent-heading-actions">{state.view === 'conversation' && <>{!foreign && <ProjectTasks/>}<button className="icon-btn" aria-label={phone ? kind?.title ?? tr('画布') : tr('恢复三栏')} title={phone ? kind?.title ?? tr('画布') : tr('恢复三栏')} onClick={() => mobile ? showCanvas() : state.setView('split')}>{mobile ? kind ? <LayoutGrid /> : <Shapes /> : <PanelsTopLeft />}</button></>}{state.view === 'split' && <button className="icon-btn" aria-label={tr('展开完整对话')} onClick={() => state.setView('conversation')}><Icon name="open" size={14} /></button>}{!phone && <button className="icon-btn" aria-label={tr('收起 Agent 对话')} title={tr('收起 Agent 对话') + (host.platform === 'darwin' ? ' · ⌘J' : ' · Ctrl+J')} onClick={() => state.setView('workspace')}><PanelLeftClose size={16} /></button>}</div></header>
      <div className="agent-messages" ref={messagesRef} onScroll={event => {
        const el = event.currentTarget, end = el.scrollHeight - el.scrollTop - el.clientHeight < 90
        // A picture that arrives also moves the end away. Only going up means the person wants to stay there.
        following.current = end || following.current && el.scrollTop >= scrolled.current
        scrolled.current = el.scrollTop
      }}>
        {session?.partial && <div className="agent-reading" role="status">{unread ? <>{unread}<button onClick={() => read(session.id)}>{tr('重试')}</button></> : <><span className="agent-spinner" />{tr('正在读取对话…')}</>}</div>}
        {!session?.messages.length && !session?.partial && <div className="agent-welcome"><div className="agent-welcome-symbol"><Icon name="spark" size={25} /></div><h3>{tr('想法交给 Agent，')}<br/>{about ? about.line : tr('成果留在文件里。')}</h3>{!about && <p>{tr('写脚本、拆分镜、整理素材、生成代码。')}<br/>{tr('选中工作区里的文件，就能接着创作。')}</p>}<div className="agent-suggestions">{about ? about.examples.map(text => <button key={text} onClick={() => { state.draft(text); textRef.current?.focus() }}><Icon name="spark" size={15} /><span>{text}</span><Icon name="chevron" size={12} /></button>) : [tr('帮我写一份 60 秒的软件宣传脚本，保存为 Markdown，并生成分镜表 CSV。'), tr('查看我引用的资料，整理成一份创作大纲，保存到当前工作目录。'), tr('帮我写一个 Python 脚本，列出当前目录的文件信息并导出 CSV；先保存代码，不执行。')].map((text, i) => <button key={text} onClick={() => { state.draft(text); textRef.current?.focus() }}><Icon name={i === 0 ? 'file' : i === 1 ? 'folder' : 'path'} size={15} /><span>{[tr('写宣传脚本与分镜表'), tr('根据资料整理创作大纲'), tr('写一个文件整理脚本')][i]}</span><Icon name="chevron" size={12} /></button>)}</div></div>}
        {session && feed && <Conversation key={session.id} session={session} rows={feed.displayRows} linked={linked} following={following} />}
        {busy && session && <RunningLine session={session} text={session.status === 'waiting' || !feed?.active.length ? (runningStepShown(session) ? tr('本轮进行中') : session.activity) : feed.progress} />}
        {session?.requests.map(request => <RequestCard key={request.id} request={request} sessionId={session.id} />)}
        {session?.error && !busy && <AgentFailure key={'failure:' + session.id} session={session} detecting={detecting} onRestore={() => {
          const previous = session.messages.findLast(m => m.role === 'user')
          if (!previous) return
          if (!draft.text.includes(previous.text)) state.draft([draft.text, previous.text].filter(Boolean).join('\n\n'))
          if (!draft.skill && previous.skill) state.setSkill(previous.skill)
          for (const ref of previous.references ?? []) state.reference(ref)
          textRef.current?.focus()
        }} />}
        {session && !busy && session.changes.length > 0 && <Deliveries key={session.messages.findLast(m => m.role === 'user' && !m.steering)?.id} session={session} />}
        {!busy && feed?.progress && !feed.inlineProgress && <div role="status" className="background-jobs" data-error={!feed.active.length}>
          {!!feed.active.length && <span className="agent-spinner" />}{feed.progress}
        </div>}
        {session && !busy && !session.error && !feed?.turnBoard && !feed?.progress && session.messages.length > 0 && <div className="agent-turn-state">{tr(statusText[session.status])}{session.status === 'completed' && !session.changes.length && !kind ? ' ' + tr('· 本轮未检测到文件变化') : ''}</div>}
      </div>
    </section>

    {foreign ? <ForeignProject session={session!} /> : <section className="agent-dock desktop-dock" aria-label={tr('Agent 输入区')}>
      <div className="agent-composer">
        {session && !!session.queue?.length && <PromptQueue session={session} focus={() => textRef.current?.focus()} />}
        {picker.menu}
        {(draft.skill || detached.length > 0 || context.length > 0) && (
          <div className="agent-reference-list">
            {pictures.map(({ file, src }) => <DraftImage key={file.path} file={file} src={src} open={() => void previewAgentFile(file.path)}
              remove={() => { state.removeReference(file.path); textRef.current?.focus() }} />)}
            {draft.skill && <span className="agent-reference agent-skill" title={draft.skill.instructions}>
              <Icon name="spark" size={12} />
              <span>{tr(draft.skill.title)}</span>
              <button aria-label={`${tr('移除技能')} ${draft.skill.title}`} onClick={() => {
                state.setSkill()
                textRef.current?.focus()
              }}><Icon name="close" size={12} /></button>
            </span>}
            {context.map(item => <span key={'context:' + item.id} className="agent-reference agent-context" title={tr('会随消息一起交给 Agent')}>
              <Rows3 size={12} /><span>{item.label}</span>
              <button aria-label={`${tr('不带上')} ${item.label}`} onClick={() => { dropContext(item); textRef.current?.focus() }}><Icon name="close" size={12} /></button>
            </span>)}
            {others.map(file => (
              <span key={file.path} className="agent-reference" title={file.path}>
                {file.kind === 'dir' ? <Folder size={12} /> : <FileMark name={file.name} path={file.path} />}
                <span>{file.name}</span>
                <button aria-label={`${tr('移除引用')} ${file.name}`} onClick={() => {
                  state.removeReference(file.path)
                  textRef.current?.focus()
                }}><Icon name="close" size={12} /></button>
              </span>
            ))}
          </div>
        )}
        <form id="agent-task-form" onSubmit={event => { event.preventDefault(); send() }}>
          <div className="agent-prompt-field">
          <PromptMentions text={draft.text} references={draft.references} input={textRef} />
          <textarea ref={textRef} id="agent-prompt" aria-label={tr('给 Agent 的任务')} value={draft.text}
            placeholder={!cwd ? tr('先打开文件夹，再开始创作…') : busy ? (session?.canSteer ? tr('补充要求… Enter 追加，Tab 排队') : tr('可先输入要求，Tab 加入队列…')) : draft.skill ? tr('写下这次的具体要求…') : tr('输入 / 选择技能，@ 引用项目文件…')}
            maxLength={100000} aria-autocomplete="list" aria-controls={picker.controls} aria-activedescendant={picker.active}
            onBlur={picker.close} onClick={event => { outOfMention(event.currentTarget, draft.references); picker.update(event.currentTarget) }}
            onChange={event => { changeDraft(event.target.value); picker.update(event.currentTarget) }}
            onPaste={event => {
              const files = clipboardImages(event.clipboardData, window.desktop.filePath)
              if (!files.length) return
              event.preventDefault()
              void pasteImages(files)
            }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229 || picker.keyDown(event)) return
              const move = mentionKey(event, draft.text, draft.references)
              if (move) {
                event.preventDefault()
                if (move.text !== undefined) changeDraft(move.text)
                const field = event.currentTarget
                if (move.text === undefined) field.setSelectionRange(move.caret, move.caret)
                else requestAnimationFrame(() => field.setSelectionRange(move.caret, move.caret))
                return
              }
              if (busy && ready && event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.preventDefault()
                if (!event.repeat) send(true)
              } else if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                if (!event.repeat) send()
              }
            }} rows={mobile ? 1 : 2} />
          </div>
        </form>
        <div className="agent-tools">
          <button className="agent-more" aria-haspopup="menu" aria-label={tr('添加与设置')} data-reference={!!reference || undefined}
            title={[tr('添加图片、引用选中文件、工作目录、录制'), cwd ? tr('本机 ·') + ' ' + cwd : tr('先打开一个文件夹')].join('\n')} onClick={openMore}><Plus /></button>
          {tools}
          {cwd && state.loaded && <ApprovalPicker key={JSON.stringify([session?.id, provider, cwd])} id={session?.id} cwd={cwd} />}
          {session && !session.partial && <ContextMeter session={session} />}
          <AgentPicker session={session} provider={provider} detecting={detecting} detect={() => void refreshCli()} />
          {/* One main button at a time: stop while it runs and nothing is written; once something is, send it into this
              turn, with queueing beside it and stop made small. */}
          {busy && !ready && <button className="agent-send stop" type="button" disabled={stopping} title={tr('停止任务')}
            aria-label={tr('停止 Agent 任务')} onClick={() => void stop()}><span /></button>}
          {busy && ready && <>
            <button type="button" className="agent-stop-mini" disabled={stopping} title={tr('停止任务')}
              aria-label={tr('停止 Agent 任务')} onClick={() => void stop()}><span /></button>
            {session?.canSteer && <button type="button" className="agent-queue" title={tr('本轮完成后发送 · Tab')}
              aria-label={tr('加入队列')} onClick={() => send(true)}>{tr('排队')}</button>}
          </>}
          {busy && ready && !session?.canSteer
            ? <button type="button" className="agent-send" title={tr('本轮完成后发送 · Tab')} aria-label={tr('加入队列')} onClick={() => send(true)}><ListEnd /></button>
            : (!busy || ready) && <button form="agent-task-form" className="agent-send" type="submit"
              disabled={!ready || (!busy && !install?.available)}
              title={busy ? tr('追加到本轮 · Enter') : tr('发送任务 · Enter')}
              aria-label={busy ? tr('追加到本轮') : tr('发送给 Agent')}><ArrowUp /></button>}
        </div>
        {state.loaded && !install?.available && (() => {
          const manual = <div className="agent-install-state"><span>{tr('请在终端安装并登录') + ' '}{AGENT_LABELS[provider]}。</span><button disabled={detecting} onClick={() => void refreshCli()}>{detecting ? tr('检测中…') : tr('重新检测')}</button></div>
          return provider === 'codex' && native ? <CodexInstall detecting={detecting} detect={() => void refreshCli()} fallback={manual} /> : manual
        })()}
        {state.error && <div className="agent-inline-error" role="alert"><span>{state.error}</span><button aria-label={tr('关闭错误提示')} onClick={state.clearError}><Icon name="close" size={12} /></button></div>}
      </div>
      <LowAccount provider={provider} />
    </section>}

  </>
}

/** On a phone: a conversation of a project that is not open. Going on opens that project, on the computer as well. */
function ForeignProject({ session }: { session: AgentSession }) {
  const tr = useT(), [busy, setBusy] = useState(false)
  const open = async () => {
    setBusy(true)
    try { if (await openProjectPath(session.projectRoot!, entry => { useUi.getState().set({ root: entry, preview: null, mode: 'canvas', pathEditing: null, codeFocus: null, selected: null, multiSelection: [] }); engine?.setRoot(entry) })) useAgent.getState().select(session.id) }
    finally { setBusy(false) }
  }
  return <section className="agent-dock agent-foreign"><p>{tr('这段对话属于「{name}」。继续对话会让电脑也打开这个项目。').replace('{name}', basename(session.projectRoot ?? session.cwd))}</p>
    <button disabled={busy || !session.projectRoot} onClick={() => void open()}>{tr('打开这个项目')}</button></section>
}

/** A long conversation holds thousands of elements. Draw it again only when the conversation itself
 * changes, not while the person types, picks files or moves the canvas. */
const Conversation = memo(function Conversation({ session, rows, linked, following }: { session: AgentSession; rows: TimelineRow[]; linked?: SequenceSelection; following: RefObject<boolean> }) {
  const tr = useT()
  const { start, more, earlier } = useEarlierRows(rows, linked ? rows.findIndex(row => row.id === linked.messageId) : -1, following)
  return <>{start > 0 && <button ref={more} type="button" className="agent-earlier" onClick={earlier}>{tr('更早的消息')}</button>}{rows.slice(start).map(row =>
    <Row key={row.id} row={row} sessionId={session.id} provider={session.provider} cwd={session.cwd} active={linked?.messageId === row.id ? linked : undefined} />)}</>
})

/** While an agent works the conversation arrives anew several times a second, mostly unchanged. Only rows that say something else are drawn. */
const Row = memo(function Row({ row, sessionId, provider, cwd, active }: { row: TimelineRow; sessionId: string; provider: string; cwd: string; active?: SequenceSelection }) {
  if (row.kind === 'tools') return <ToolSteps tools={row.tools} cwd={cwd} open={path => void previewAgentFile(path)} image={name => assetUrl('agent-image', sessionId + '/' + name)} />
  if (row.kind === 'workspace') return <WorkspaceStep sessionId={sessionId} message={row.message} cwd={cwd} assets={row.assets} active={active} />
  if (row.kind === 'change') return <ProjectChange sessionId={sessionId} message={row.message} />
  if (row.kind === 'media') return <MediaJobCard jobs={row.jobs} cwd={cwd} />
  return <Message message={row.message} files={row.files} provider={provider} cwd={cwd} sessionId={sessionId} />
}, same)

function Message({ message, provider, cwd, files, sessionId }: { files?: ReadonlyMap<string,string>; message: AgentMessage; provider: string; cwd: string; sessionId: string }) {
  const tr = useT()
  // Files the text mentions show as chips where they are mentioned; the row above keeps the others.
  const inline = message.role === 'user' ? mentioned(message.text, message.references ?? []) : new Set<string>()
  const detached = message.references?.filter(file => !inline.has(file.path)) ?? []
  const labels = message.context?.flatMap(c => c.label ?? []) ?? []
  const references = message.steering || message.skill || detached.length || labels.length ? <div className="agent-message-references">
    {message.steering && <span className="agent-skill">{tr('本轮补充')}</span>}
    {message.skill && <span className="agent-skill" title={message.skill.instructions}>
      <Icon name="spark" size={11} />{message.skill.title}
    </span>}
    {labels.map(label => <span key={label}><Rows3 size={11} />{label}</span>)}
    {detached.map(file => <span key={file.path} title={file.path}>
      <Icon name={file.kind === 'dir' ? 'folder' : 'file'} size={11} />{file.name}
    </span>)}
  </div> : null
  const pictures = message.references?.flatMap(file => file.kind === 'file' ? workspaceImage(encodeURIComponent(file.path), cwd, file.name, assetUrl) ?? [] : []) ?? []
  const content = <MessageText files={files} text={message.text} cwd={cwd} references={inline.size ? message.references : undefined} />
  if (message.answered) return <AnsweredCard answered={message.answered} />
  // A reply that ends with questions shows them as the question card; the answers go out as the next message.
  if (message.role === 'assistant' && message.ask?.length)
    return <QuestionPanel request={{ title: AGENT_LABELS[provider as 'codex' | 'claude'] + ' 的提问', detail: '', questions: message.ask }}
      answer={(approved, answers) => window.desktop.agent.answerAsk(sessionId, message.id, approved ? answers : null)} />
  if (message.role === 'notice') return <CompactNotice text={message.text} compact={message.compact ?? {}} />
  if (message.role === 'user') return <UserMessage references={<>{references}<ImageGallery images={pictures} open={path => void previewAgentFile(path)} /></>}>{content}</UserMessage>
  return <article className={'agent-message ' + message.role}>
    {message.role === 'assistant' && <div className="agent-message-author">
      <AgentMark provider={provider} />{AGENT_LABELS[provider as 'codex' | 'claude']}
    </div>}
    {references}{content}
  </article>
}

/** Text remains escaped by React; code fences get their own copyable block. */
function MessageText({ text, cwd, files, references }: { text: string; cwd: string; files?: ReadonlyMap<string,string>; references?: AgentReference[] }) {
  const tr = useT()
  const plain = references && ((run: string) => mentionParts(run, references).map(part => part.file
    // A span, not a button, so a long name wraps with the sentence instead of being cut off.
    ? <span key={part.from} role="button" tabIndex={0} className="agent-mention" title={tr('预览') + ' ' + part.file.path}
      onClick={() => void previewAgentFile(part.file!.path)}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void previewAgentFile(part.file!.path) } }}>
      <Icon name={part.file.kind === 'dir' ? 'folder' : 'file'} size={11} />{part.file.name}</span>
    : part.text))
  return <AgentMarkdown text={text} plain={plain} inlineFile={files && (label => {
    const path = files.get(label.replace(/^\.\//, ''))
    if (path) return <button className="agent-file-link" title={tr('预览') + ' ' + path} onClick={() => void previewAgentFile(path)}>{label}</button>
  })} image={(label, url) => {
    const picture = workspaceImage(url, cwd, label, assetUrl)
    return picture && <ImageGallery images={[picture]} open={path => void previewAgentFile(path)} />
  }} fileLink={(label, url) => {
    const target = url.replace(/^<|>$/g, '').replace(/:\d+(?::\d+)?$/, ''), base = cwd.replace(/\\/g, '/').replace(/\/$/, '')
    const normalized = target.replace(/\\/g, '/')
    const path = normalized.startsWith(base + '/') ? normalized : !/^(\/|[a-z]+:)/i.test(normalized) ? base + '/' + normalized.replace(/^\.\//, '') : null
    if (!path || path.split('/').includes('..')) return <span>{label}</span>
    return <button className="agent-file-link" title={path} onClick={() => void viewAgentFile({ path, name: basename(path), kind: 'modified' })}><Icon name="file" size={12} />{label}</button>
  }} />

}

/** What the agent is doing now: its own thinking or plan step when it shares one, and how long the turn has run. */
function RunningLine({ session, text }: { session: AgentSession; text?: string }) {
  const tr = useT()
  const kind = session.status === 'running' ? session.activityKind : undefined
  const start = session.messages.findLast(m => m.role === 'user' && !m.steering)?.at
  return <div role="status" className={'agent-running ' + (session.status === 'waiting' ? 'waiting' : '')} data-kind={kind}>
    <span className="agent-spinner" />
    {kind && <strong>{tr(kind === 'thinking' ? '思考' : '计划')}</strong>}
    <span title={text}>{text}</span>
    {start && <small><Elapsed since={start} /></small>}
  </div>
}

function RequestCard({ request, sessionId }: { request: AgentRequest; sessionId: string }) {
  if (request.kind === 'question' && request.questions?.length)
    return <QuestionPanel request={request} answer={(approved, answers) => window.desktop.agent.answer(sessionId, request.id, { approved, answers } satisfies AgentAnswer)} />
  return <AnswerCard request={request} sessionId={sessionId} />
}
function AnswerCard({ request, sessionId }: { request: AgentRequest; sessionId: string }) {
  const tr = useT()
  const [answers, setAnswers] = useState<Record<string, string[]>>({}), [sending, setSending] = useState(false), [error, setError] = useState('')
  const respond = async (approved: boolean, allowForTurn = false) => {
    setSending(true); setError('')
    try { await window.desktop.agent.answer(sessionId, request.id, { approved, answers, allowForTurn } satisfies AgentAnswer) }
    catch (error) { setError(String(error)); setSending(false) }
  }
  return <section className="agent-request" role="group" data-action={!!request.action || undefined} aria-label={tr(request.title)}><h3>{tr(request.title)}</h3>{request.detail && <pre>{request.detail}</pre>}{request.questions?.map(question => <div className="agent-question" key={question.id}><label htmlFor={'question-' + question.id}>{question.question}</label>{question.options && <div>{question.options.map(({ label: option }) => <button className={answers[question.id]?.includes(option) ? 'selected' : ''} key={option} onClick={() => setAnswers(current => ({ ...current, [question.id]: question.multiple ? current[question.id]?.includes(option) ? current[question.id].filter(a => a !== option) : [...current[question.id] ?? [], option] : [option] }))}>{option}</button>)}</div>}<input id={'question-' + question.id} type={question.secret ? 'password' : 'text'} placeholder={tr('也可以直接填写')} value={(answers[question.id] ?? []).join('、')} onChange={event => setAnswers(current => ({ ...current, [question.id]: [event.target.value] }))} /></div>)}
    {request.turnApproval && <p className="agent-approval-scope">
      {request.turnApproval === 'command'
        ? tr('本轮允许后，命令、目录和申请理由相同时不再询问。')
        : tr('本轮允许后，Codex 可继续修改上述文件，任务结束后失效。')}
    </p>}
    {error && <p className="agent-request-error">{error}</p>}
    <div className="agent-request-actions">
      <button disabled={sending} onClick={() => void respond(false)}>{request.cancelOnDeny ? tr('停止任务') : request.action ? tr('取消') : request.kind === 'approval' ? tr('拒绝') : tr('跳过')}</button>
      {request.turnApproval && <button className="agent-allow-turn" disabled={sending}
        onClick={() => void respond(true, true)}>{tr('本轮允许')}</button>}
      <button className="primary" disabled={sending}
        onClick={() => void respond(true)}>{request.action ?? (request.kind === 'approval' ? tr('允许这一次') : tr('提交回答'))}</button>
    </div>
  </section>
}
