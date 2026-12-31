import { UsageEntry, type OpenSettings } from '../usage/UsageEntry'
import { UpdateEntry } from '../preferences/UpdateProgress'
import { AccountEntry } from '../account/AccountEntry'
import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { useContext, useEffect, useRef, useState } from 'react'
import { answerPreview } from '../agent/markdown'
import { LocalPreview } from './Cloud'
import {
  FolderPlus, Folder, FolderOpen, ChevronDown, ChevronRight, Plus,
  Blocks,
  LogOut,
  CircleAlert,
  Pause,
  PanelLeft,
  PanelRight,
  Search,
  SquarePen,
  Settings2,
  X,
} from 'lucide-react'
import type { ConversationSummary } from '@core/cloud'
import { desktop, native, host, phone } from '../sources/runtime'
import { useUi } from '../ui/store'
import { openProjectPath, toast } from '../ui/ops'
import { showPopup } from '../ui/CanvasMenu'
import { turn, useMobile } from '../mobile/nav'
import { SidebarPlugins } from '../plugins/SidebarPlugins'
import { PluginIcon, tintOf } from '../plugins/look'
import { usePlugins } from '../plugins/store'
import { kindOf } from '@core/projects'
import { newKinds } from '../projects/kinds'
import { forgetProject, newProject, useProjects } from '../projects/store'
import type { Entry, MenuItem } from '@core/types'
import { projectGroups, type ThreadResult } from './sessionProjects'
import { request } from '../sources/cloud'
import { useAgent } from '../agent/store'
import { confirmed } from '../ui/confirm'
import { AGENT_LABELS } from '@core/agent'

const formatters = new Map<string, Intl.DateTimeFormat>()
function dateFormat(locale: string, kind: 'time' | 'date') {
  const key = locale + kind
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(locale, kind === 'time'
    ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric' }))
  return formatters.get(key)!
}
function resultSummary(session: ConversationSummary) {
  if (session.status !== 'completed') return
  switch (session.action) {
    case 'sequence':
      return '分镜 · 关键帧 · 成片'
    case 'storyboard':
      return '已保存分镜表'
    case 'image':
      return '已生成图片'
    case 'video':
      return '已生成视频'
    case 'reply':
      return answerPreview(session.answer)
  }
}
/** Renames in place. Enter or leaving the field keeps the name, Esc keeps the old one. */
function TitleField({ title, save, done }: { title: string; save: (title: string) => Promise<void>; done: () => void }) {
  const tr = useT()
  const finished = useRef(false)
  const finish = (value?: string) => {
    if (finished.current) return
    finished.current = true
    done()
    const next = value?.replace(/\s+/g, ' ').trim()
    if (next && next !== title) void save(next).catch(error => toast(error instanceof Error ? error.message : String(error), { kind: 'bad' }))
  }
  return <input className="thread-rename" defaultValue={title} maxLength={64} autoFocus aria-label={tr('会话名称')}
    onFocus={event => event.currentTarget.select()} onBlur={event => finish(event.currentTarget.value)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Enter') { event.preventDefault(); finish(event.currentTarget.value) }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish() }
    }} />
}
/** The menu of a row in the list. The row stays marked meanwhile, so it is clear what the menu is about. */
async function rowMenu(event: React.MouseEvent, title: string, label: string, items: MenuItem[]) {
  event.preventDefault()
  const row = event.currentTarget as HTMLElement
  row.dataset.menu = ''
  try { return await showPopup(items, event.clientX, event.clientY, { title, label }) }
  finally { delete row.dataset.menu }
}

/** Of the computer in front of the user. */
const mac = native ? host.platform === 'darwin' : navigator.platform.includes('Mac')

function SessionLine({ session, active, choose }: {
  session: ThreadResult
  active: boolean
  choose: (id: string) => void
}) {
  const tr = useT()
  const { status = 'idle', title, activity } = session
  const mobile = useMobile()
  const [editing, setEditing] = useState(false)
  const renameable = desktop && !!window.desktop.agent?.rename
  const running = status === 'running' || status === 'starting'
  const locale = usePreferences(s => s.locale)
  const date = new Date(session.updatedAt)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const stamp = date.toDateString() === today.toDateString() ? dateFormat(locale, 'time').format(date)
    : date.toDateString() === yesterday.toDateString() ? tr('昨天') : dateFormat(locale, 'date').format(date)
  const summary = resultSummary(session)
  const detail = (summary && session.action !== 'reply' ? tr(summary) : summary) || activity || ({
    failed: tr('任务未完成'), stopped: tr('已停止'), waiting: tr('等待确认'), completed: tr('已完成'),
    starting: tr('正在连接'), running: tr('正在处理'), idle: session.preview?.split('\n').at(-1) ?? '',
  }[status])
  // Every row keeps one line. What a running session is doing goes in its tooltip, not a line that pushes the list down.
  const marker = running || status === 'waiting' ? <i className="thread-dot" aria-hidden />
    : status === 'failed' ? <CircleAlert aria-hidden /> : status === 'stopped' ? <Pause aria-hidden /> : null
  const accessible = [title, session.excerpt, detail, stamp].filter(Boolean)
  // For good: the conversation goes here, from its project and from its CLI's own records.
  const remove = async () => {
    if (running) return toast(tr('请先停止这个会话，再删除'), { kind: 'bad' })
    const provider = useAgent.getState().sessions.find(s => s.id === session.id)?.provider
    const cli = provider ? AGENT_LABELS[provider] : 'CLI'
    if (!await confirmed({ title: tr('删除「{title}」吗？').replace('{title}', title), action: tr('删除'),
      detail: tr('对话会从客户端和 {cli} 的记录里一起删除，无法恢复。项目里的文件不受影响。').replace('{cli}', cli) })) return
    try {
      const result = await window.desktop.agent.remove(session.id)
      useAgent.setState(state => ({ sessions: state.sessions.filter(s => s.id !== session.id), activeId: state.activeId === session.id ? null : state.activeId }))
      toast(result.cli ? tr('会话已删除。') + result.cli : tr('会话已删除'), result.cli ? { kind: 'bad' } : undefined)
    } catch (error) { toast(String(error).replace(/^Error:\s*Error invoking remote method '[^']*':\s*(Error:\s*)?/, ''), { kind: 'bad' }) }
  }
  const menu = async (event: React.MouseEvent<HTMLButtonElement>) => {
    try {
      const action = await rowMenu(event, title, '会话操作', [{ id: 'rename', label: tr('重命名') }, { type: 'separator' }, { id: 'enter', label: tr('打开工作目录') }, { id: 'reveal', label: tr('显示会话文件') }, { type: 'separator' }, { id: 'delete', label: tr('删除') }])
      if (action === 'rename') setEditing(true)
      if (action === 'enter') {
        await window.desktop.agent.openDirectory({ sessionId: session.id })
          .catch(() => toast(tr('无法打开目录，请检查文件夹是否仍在原位置'), { kind: 'bad' }))
      }
      if (action === 'reveal') await window.desktop.agent.revealSession(session.id)
      if (action === 'delete') await remove()
    } catch { toast(tr('无法定位会话文件，请检查项目目录'), { kind: 'bad' }) }
  }
  if (editing) return <div className="wb-session" data-state={status} data-editing aria-pressed={active}>
    <TitleField title={title} done={() => setEditing(false)} save={next => window.desktop.agent.rename(session.id, next)} />
  </div>
  return (
    <button className="wb-session" onContextMenu={native ? menu : undefined} data-state={status} aria-pressed={active}
      aria-label={accessible.join('，')} title={accessible.join('\n') + (renameable ? '\n' + tr('双击重命名') : '')}
      onClick={() => choose(session.id)} onDoubleClick={renameable ? () => setEditing(true) : undefined}>
      <span className="thread-label">{title}</span>
      <span className="thread-meta">
        {marker ?? <time dateTime={date.toISOString()}>{stamp}</time>}
      </span>
      {mobile && !session.excerpt && <span className="thread-preview">{detail || session.preview || tr('还没有消息')}</span>}
      {session.excerpt && <span className="thread-match">{session.excerpt}</span>}
    </button>
  )
}
export interface ConversationList {
  sessions: ConversationSummary[]
  recentProjects?: string[]
  activeId: string | null
  loaded: boolean
  select(id: string | null, project?: string): void
}

export function Sidebar({
  threads,
  paths,
  onSkills,
  onSettings,
  onProject,
  onRoot,
  hide,
  leave,
  query,
  search,
}: {
  onSkills: () => void
  onSettings: OpenSettings
  onRoot: (entry: Entry) => void
  onProject: () => void
  threads: ConversationList
  paths: string[]
  hide: () => void
  /** Goes back from a page that covers the workspace. Not there while none does. */
  leave?: () => void
  query: string | null
  search: (value: string | null) => void
}) {
  const tr = useT()
  const local = useContext(LocalPreview)
  const mobile = useMobile()
  const view = useAgent((s) => s.view)
  const setView = useAgent((s) => s.setView)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (query === '') input.current?.focus()
  }, [query])
  const needle = query?.trim().toLowerCase() ?? ''
  const root = useUi(s => s.root)
  const groups = projectGroups(threads.sessions, paths, needle)
  const first = groups[0]?.rows[0]
  const [folded, setFolded] = useState<Set<string>>(() => new Set())
  const { items, kinds } = useProjects(), plugins = usePlugins(s => s.list), choices = newKinds(kinds).length > 0
  const projectMenu = async (event: React.MouseEvent, project: string, bare: boolean) => {
    try {
      const label = tr(host.platform === 'darwin' ? '在 Finder 中打开' : '在资源管理器中打开')
      const action = await rowMenu(event, project.split(/[\\/]/).at(-1)!, '项目操作', [...(native ? [{ id: 'enter', label }] : []), { id: 'copy-path', label: tr('复制路径') },
        // A project with conversations is listed because of them.
        ...(bare && !phone && project !== root?.path && items.get(project)?.listed ? [{ type: 'separator' as const }, { id: 'close', label: tr('从列表移除') }] : [])])
      if (action === 'close') return await forgetProject(project)
      if (action === 'enter') await window.desktop.agent.openDirectory({ project })
      if (action === 'copy-path') await window.desktop.copyText(project).then(
        () => toast(tr('已复制路径'), { kind: 'ok' }),
        () => toast(tr('复制失败'), { kind: 'bad' })
      )
    } catch { toast(tr('无法打开目录，请检查文件夹是否仍在原位置'), { kind: 'bad' }) }
  }
  const switching = useRef(false)
  const isFolded = (path: string) => folded.has(path)
  const fold = (path: string, collapse: boolean) => setFolded(previous => {
    const next = new Set(previous)
    if (collapse) next.add(path)
    else next.delete(path)
    return next
  })
  const choose = async (id: string | null | undefined, path = root?.path) => {
    if (!path) return onProject()
    if (switching.current) return
    // On a phone, reading a conversation of another project leaves the computer where it is.
    const reading = phone && path !== root?.path && typeof id === 'string'
    if (phone && path !== root?.path && id === undefined) return fold(path, !isFolded(path))
    const state = useUi.getState()
    if (path !== state.root?.path && !reading) {
      switching.current = true
      const opened = await openProjectPath(path, onRoot)
      switching.current = false
      if (!opened) return
    }
    turn('in', () => {
      leave?.()
      fold(path, false)
      if (id !== undefined) threads.select(id, path)
      search(null)
      // Looking at another project is no reason to bring back a conversation that was put away.
      if (id !== undefined) {
        if (window.innerWidth <= 690) setView('conversation')
        else if (view === 'workspace') setView('split')
      }
      if (window.innerWidth <= 850) hide()
    })
    if (id === null) requestAnimationFrame(() => document.getElementById('agent-prompt')?.focus())
  }
  return (
    <aside className="wb-sidebar" aria-label={tr('Agent 会话列表')}>
      <div className="wb-head">
        {phone && <strong>{tr('对话')}</strong>}
        {!phone && (view === 'conversation' || view === 'workspace' && !root) && (
          <button title={tr('恢复三栏')} onClick={() => setView('split')}>
            <PanelRight />
          </button>
        )}
        {!mobile && query === null && <button className="open-search" title={tr('搜索会话') + ' · ' + (mac ? '⌘K' : 'Ctrl+K')} aria-label={tr('搜索会话')} onClick={() => search('')}><Search /></button>}
        {mobile ? <button className="phone-new" title={tr('新建会话')} aria-label={tr('新建会话')} onClick={() => void choose(null)}><SquarePen /></button>
          : <button title={tr('收起侧边栏')} onClick={hide}>
          <PanelLeft />
        </button>}
      </div>
      {/* A conversation belongs to a project, so it starts at the plus beside one. */}
      {!phone && <button className="open-project" aria-haspopup={native && choices ? 'menu' : undefined}
        onClick={native ? event => void newProject(event.currentTarget, tr, onProject, onRoot) : onProject} title={native ? tr('新建，或打开已有的文件夹') : tr('选择一个文件夹作为项目目录')}>
        {desktop && !native ? <FolderOpen /> : <FolderPlus />}
        {desktop && !native ? tr('打开项目') : tr('新建项目')}{native && choices && <ChevronDown className="open-project-more" />}</button>}
      {!mobile && <button onClick={onSkills}><Blocks/>{tr('技能中心')}</button>}
      {desktop && !mobile && <SidebarPlugins opened={() => { if (window.innerWidth <= 850) hide() }} />}
      {query === null ? mobile && (
        <button className="open-search" onClick={() => search('')}>
          <Search />
          {tr('搜索会话')}
        </button>
      ) : (
        <div className="wb-search">
          <input
            ref={input}
            placeholder={desktop ? tr('搜索项目、对话或文件名') : tr('搜索项目或会话')}
            aria-label={tr('搜索会话')}
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') search(null)
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && groups.length) void choose(first?.id, groups[0].path)
            }}
          />
          <button onClick={() => search(null)} title={tr('结束搜索')}>
            <X />
          </button>
        </div>
      )}
      {!mobile && <div className="wb-label">{needle ? tr('搜索结果') : tr('项目')}</div>}
      <nav className="wb-sessions" aria-label={tr('项目与会话')}>
        {groups.map(({ path, rows, name, parent }) => {
          const current = path === root?.path
          const collapsed = !needle && isFolded(path)
          const Mark = current ? FolderOpen : Folder, kind = kindOf(kinds, items.get(path)), plugin = kind && plugins.find(p => p.key === kind.key)
          const busy = rows.some(row => row.status === 'running' || row.status === 'starting' || row.status === 'waiting')
          return <section key={path} className="thread-project" data-current={current} aria-label={path}>
            <div className="project-line" data-collapsed={collapsed} onContextMenu={desktop ? event => void projectMenu(event, path, !threads.sessions.some(s => s.projectRoot === path)) : undefined}>
              <button className="project-open" title={path} aria-current={current ? 'true' : undefined}
                onClick={() => { if (!current || needle) return void choose(undefined, path); if (leave) leave(); else fold(path, !collapsed) }}>
                {plugin ? <span className="project-kind" style={tintOf(plugin)}><PluginIcon plugin={plugin} /></span> : <Mark />}<span>{name}{parent && <small>{parent}</small>}</span>
              </button>
              {!needle && !(kind && !rows.length) && <button className="project-fold" aria-label={(collapsed ? tr('展开') : tr('折叠')) + name}
                aria-expanded={!collapsed} onClick={() => fold(path, !collapsed)}><ChevronRight /></button>}
              {collapsed && !(kind && !rows.length) && <span className="project-count" aria-hidden>{busy && <i className="thread-dot" />}{rows.length}</span>}
              <button className="project-add" title={tr('新建会话') + ' · ' + name} aria-label={tr('新建会话') + ' · ' + name}
                onClick={() => void choose(null, path)}><Plus /></button>
            </div>
            {!collapsed && (rows.length > 0 || threads.loaded && !needle && !kind) && <div className="project-sessions">
              {rows.map(session => <SessionLine key={session.id} session={session}
                active={(current || phone) && session.id === threads.activeId} choose={id => void choose(id, path)} />)}
              {!rows.length && <p>{tr('暂无会话')}</p>}
            </div>}
          </section>
        })}
        {!groups.length && <p>{!threads.loaded ? tr('正在读取会话…') : needle ? tr('没有匹配的会话') : tr('请选择项目文件夹')}</p>}
      </nav>
      {native && <UpdateEntry />}
      {!mobile && <div className="wb-foot">
        {/* The desktop client signs in to 唐伯虎 here: the account takes the row, settings keeps its icon. */}
        {desktop && native ? <>
          <AccountEntry open={() => onSettings('agent')} />
          <UsageEntry settings={onSettings} />
          <button className="open-settings icon-only" aria-label={tr('设置')} title={tr('设置') + ' · ' + (mac ? '⌘ ,' : 'Ctrl+,')} onClick={() => onSettings()} aria-haspopup="dialog"><Settings2/></button>
        </> : <>
          <button className="open-settings" title={tr('设置') + ' · ' + (mac ? '⌘ ,' : 'Ctrl+,')} onClick={() => onSettings()} aria-haspopup="dialog"><Settings2/>{tr('设置')}</button>
          {desktop && !phone && <UsageEntry settings={onSettings} />}
        </>}
      </div>}
      {!desktop && !local && (
        <button onClick={() => void request('logout').then(() => location.reload())}>
          <LogOut />
          {tr('退出登录')}</button>
      )}
    </aside>
  )
}
