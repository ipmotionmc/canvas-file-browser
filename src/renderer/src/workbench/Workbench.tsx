import type { RecordingController } from '../recording/controller'
import { PRODUCT_NAME } from '@core/brand'
import { useT } from '../preferences/i18n'
import { usePreferences, changePreferences } from '../preferences/store'
import { Settings } from '../preferences/Settings'
import { SkillCenter } from './SkillCenter'
import { ProjectTasks } from './ProjectTasks'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ChevronLeft, Maximize2, Minimize2, PanelLeft, PanelRight, MessageSquare, Puzzle } from 'lucide-react'
import { fileTypeOf, isTextual, type Entry } from '@core/types'
import { sidebarSession } from '../agent/timeline'
import { AgentWorkspace } from '../agent/AgentWorkspace'
import { useAgent } from '../agent/store'
import { engine, source } from '../App'
import { desktop, native, host, phone } from '../sources/runtime'
import { TopBar } from '../ui/TopBar'
import { Toast } from '../ui/Toast'
import { FileTask } from '../ui/FileTask'
import { Preview } from '../ui/Preview'
import { CodeView } from '../ui/CodeView'
import { useUi } from '../ui/store'
import { CanvasSurface } from './CanvasSurface'
import { undoLatest } from '../ui/ops'
import { BrowserTab } from './BrowserTab'
import { CloudConversation, useCloudThreads } from './CloudConversation'
import { ProjectSearch } from './ProjectSearch'
import { WorkspaceMenu } from './WorkspaceMenu'
import { WorkspaceTabs } from './WorkspaceTabs'
import { Directory } from './Directory'
import type { DirectoryPosition } from './directoryWindow'
import { isSeed } from '@core/seed'
import { PluginHint } from '../plugins/Offers'
import { PluginLayer, usePluginHost } from '../plugins/PluginLayer'
import { PluginCenter } from '../plugins/PluginCenter'
import { AppLayer } from '../plugins/AppLayer'
import { JoinRequests } from '../plugins/SharePlugin'
import { leaveApp, pluginView, showPlain, usePlugins } from '../plugins/store'
import { SeedDetail, SeedComposer } from './SeedStudio'
import { draftKey } from './mediaNode'
import { Sidebar } from './Sidebar'
import { MissingPlugin, ProjectBar, ProjectPage } from '../projects/ProjectPage'
import { WrittenBar, WrittenPage, WrittenReturn } from '../projects/WrittenPage'
import { useWritten } from '../projects/written'
import { listedProjects, useProjectKind, useProjectList, useProjects } from '../projects/store'
import { openItem, useProjectTabs } from '../projects/tabs'
import type { ProjectKind, PluginInfo } from '@core/plugins'
import { projectOrder, readProjectOrder, recentFolders, saveProjectOrder } from './sessionProjects'
import { PaneLayout } from './PaneLayout'
import { PhoneRequests } from '../preferences/PhoneAccess'
import { PhoneConnection } from './PhoneConnection'
import { goBack, useBack, useBackLevels, useMobile } from '../mobile/nav'
import { closeFile, showTab, usePages } from '../mobile/pages'
import { PhoneTabs, type PhoneTab } from '../mobile/PhoneTabs'
import { PhoneMore } from '../mobile/PhoneMore'
import { PhoneFileBar } from '../mobile/PhoneFileBar'
import { LoginDialog } from '../account/LoginDialog'
import { Icon } from '../ui/Icon'
import { agentBusy } from '@core/agent'
import { UsagePage } from '../usage/UsagePage'
import { Guide } from '../guide/Guide'
import { guideIsPending, startGuide } from '../guide/store'
import { showUsage, UsageFeed, useUsage } from '../usage/store'

const chatShortcut = host.platform === 'darwin' ? '⌘J' : 'Ctrl+J'

/** Brings back the conversation, which can still wait for an answer while it is put away. */
function ChatButton() {
  const tr = useT(), view = useAgent(s => s.view), setView = useAgent(s => s.setView)
  const state = useAgent(s => s.sessions.some(x => x.status === 'waiting') ? 'waiting' : s.sessions.some(x => agentBusy(x.status)) ? 'busy' : undefined)
  const label = tr('展开 Agent 对话') + (state === 'waiting' ? ' · ' + tr('等待你确认操作') : state ? ' · ' + tr('正在处理任务') : '')
  return view === 'workspace' && <button className="wb-open-chat" data-state={state} aria-expanded={false} aria-label={label} title={label + ' · ' + chatShortcut}
    onClick={() => setView('split')}><Icon name="spark" size={17} /></button>
}

function Tabs({ root, onPick, onRoot, tools, onSearch, back, project }: { back?: () => void; /** A plugin shows it. It has no folders and no canvas to go through. */ project?: { plugin: PluginInfo; kind: ProjectKind }; onSearch: () => void; tools?: ReactNode; root: Entry; onPick: () => void; onRoot: (entry: Entry) => void }) {
  const tr = useT()
  const view = useAgent(s => s.view)
  const setView = useAgent(s => s.setView)
  const { plugin: written, code } = useWritten(root)
  return (
    <div className="wb-tab-row">
      {back && <button className="phone-back" aria-label={tr('返回 Agent 对话')} onClick={back}><ChevronLeft /></button>}
      <ChatButton />
      {project ? <ProjectBar root={root} {...project} /> : written && !code ? <WrittenBar root={root} plugin={written} onRoot={onRoot} /> : <TopBar onPick={onPick} onRoot={onRoot}>
        <WorkspaceTabs root={root} />
      </TopBar>}
      {tools}
      {written && code && <WrittenReturn plugin={written} />}
      {!project && !(written && !code) && view !== 'conversation' && <ProjectTasks />}
      {!project && !(written && !code) && <WorkspaceMenu onSearch={onSearch} key={root.path} root={root} onPick={onPick} onRoot={onRoot} />}
      <button className="wb-return-chat" title={tr('返回 Agent 对话')} onClick={() => setView('conversation')}>
        <MessageSquare />
      </button>
      <button
        className="wb-resize-workspace"
        title={view === 'workspace' ? tr('恢复三栏') : tr('展开工作区')}
        onClick={() => setView(view === 'workspace' ? 'split' : 'workspace')}
      >
        {view === 'workspace' ? <Minimize2 /> : <Maximize2 />}
      </button>
    </div>
  )
}

/** Only where plugins run. The hosted workspace has none. */
function PluginHost() {
  usePluginHost()
  return null
}

export function Workbench({
  children,
  conversationTools,
  recording,
  onRoot,
  onPick,
}: {
  children: ReactNode
  conversationTools?: ReactNode
  /** Its menu joins the composer's "+" menu. */
  recording?: RecordingController
  onRoot: (r: Entry) => void
  onPick: () => void
}) {
  const tr = useT()
  const agent = useAgent()
  const { view, setView } = agent
  const cloud = useCloudThreads(!desktop)
  const root = useUi((s) => s.root)
  const dir = useUi((s) => s.navigation.dir ?? s.root)
  const positions = useMemo(() => new Map<string, DirectoryPosition>(), [root])
  const preview = useUi((s) => s.preview)
  const browser = useUi((s) => s.browser)
  const browsing = browser === 'visible'
  const active = preview?.files[preview.index]
  const plain = usePlugins((s) => s.plain)
  const byPlugin = desktop && !!pluginView(active, plain)
  // The ordinary viewer goes by the name, not by the picture a plugin draws.
  const ordinary = useMemo(() => active?.fileType === 'plugin' ? { ...active, fileType: fileTypeOf(active.name) } : active, [active])
  /** The file or folder that takes up the workspace. */
  const opened = preview ? active : dir
  const mode = useUi((s) => s.mode)
  const draft = useUi((s) => s.seedDraft)
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 850px)').matches)
  const wideSide = usePreferences(s => s.settings.showSessionList)
  useProjectList(root)
  const { items, loaded: listed } = useProjects(), { item, kind } = useProjectKind(root?.path)
  const { plugin: written, code } = useWritten(root), tried = written && !code ? written : undefined
  const atItem = useProjectTabs(s => s.root === root?.path && s.at !== null)
  const shownBy = usePlugins(s => kind && s.list.find(p => p.key === kind.key))
  const recent = useMemo(() => desktop ? [...new Set([...listedProjects(items), ...listed ? [] : recentFolders()])] : [], [root?.path, items, listed])
  const [previousPaths, rememberPaths] = useState(() => readProjectOrder(desktop))
  const paths = projectOrder(previousPaths, root?.path, desktop ? recent : cloud.recentProjects,
    desktop ? agent.sessions : cloud.sessions)
  // Root and sessions hydrate separately. Saving either partial list would
  // forget the positions of projects that have not arrived yet.
  const hydrated = !!root && (desktop ? agent.loaded : cloud.loaded)
  useEffect(() => {
    if (!hydrated || paths === previousPaths) return
    rememberPaths(paths)
    saveProjectOrder(desktop, paths)
  }, [hydrated, paths, previousPaths])
  // On a phone the list is a page of its own, and the first one: the conversations that are already there.
  const mobile = useMobile(), pages = usePages()
  const [drawer, setDrawer] = useState(false)
  const narrowSide = mobile ? pages.list && !pages.more : drawer
  const setNarrowSide = (list: boolean) => mobile ? usePages.setState({ list }) : setDrawer(list)
  const [query, search] = useState<string | null>(null)
  const side = query !== null || (compact ? narrowSide : wideSide)
  const [settings, showSettings] = useState<false | 'general' | 'agent' | 'media' | 'canvas' | 'works'>(false)
  const [skillCenter,showSkills]=useState(false)
  const usage = useUsage(s => s.page), usageOpen = useUsage(s => s.open)
  // Each of these pages takes the place of the conversation and the workspace.
  const plugins = usePlugins(s => s.center)
  const app = usePlugins(s => s.app)
  const skills = skillCenter || usage || plugins || !!app
  const hidePages = () => { showSkills(false); showUsage(false); usePlugins.setState({ center: false }); leaveApp() }
  const [searchDir, setSearchDir] = useState<Entry | null>(null)
  const openSearch = () => {
    if (!dir || browsing || skills || settings || shownBy || tried) return
    if (view === 'conversation') setView('split')
    setSearchDir(searchDir ?? dir)
    if (searchDir) {
      const input = document.querySelector<HTMLInputElement>('.ps-input input')
      input?.click()
      input?.select()
    }
  }
  useEffect(() => { setSearchDir(null) }, [root?.path, browsing])
  // Once the project and its conversations are there. The first drawing of the canvas comes before.
  useEffect(() => {
    if (!native || !hydrated || !guideIsPending()) return
    const timer = setTimeout(startGuide, 900)
    return () => clearTimeout(timer)
  }, [hydrated])
  const openSkills=()=>{hidePages();showSkills(true);if(window.innerWidth<=850)hide()}
  const pointerColor = usePreferences((s) => s.palette.ui.solid)
  useEffect(() => {
    if (native) window.desktop.browser.action({ type: 'pointer', name: tr(PRODUCT_NAME), color: pointerColor })
  }, [tr, pointerColor])
  useEffect(()=> {
    if(!native)return
    return window.desktop.browser.onFocus(()=>{
      hidePages()
      if(useAgent.getState().view==='conversation')setView('split')
      useUi.getState().set({browser:'visible',preview:null,pathEditing:null})
    })
  },[setView])
  useEffect(()=>{if(usage){showSkills(false);usePlugins.setState({center:false});leaveApp()}},[usage])
  useEffect(()=>{if(app||plugins)showSkills(false)},[app,plugins])
  useEffect(()=>{hidePages()},[root?.path,desktop?agent.activeId:cloud.activeId])
  const hide = () => {
    if (compact) setNarrowSide(false)
    else if (wideSide) changePreferences({ showSessionList: false })
    search(null)
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase()==='f' &&
          (event.shiftKey || (!preview && !(event.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true]'))) &&
          !event.defaultPrevented && !event.isComposing && !document.querySelector('dialog[open]') && !browsing && !skills && dir) {
        event.preventDefault()
        openSearch()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        showSettings('general')
        return
      }
      if(event.key==='Escape'&&skills&&!app){hidePages();return}
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.defaultPrevented) {
        event.preventDefault()
        search('')
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [skills, app, browsing, settings, dir, searchDir, view, preview])
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 850px)')
    const resize = () => setCompact(narrow.matches)
    narrow.addEventListener('change', resize)
    return () => narrow.removeEventListener('change', resize)
  }, [])
  const mac = native && host.platform === 'darwin'
  useEffect(() => {
    if (engine) engine.directoryMode = mode !== 'canvas'
  }, [mode, root])
  const chat = mobile && !pages.more && !side && view === 'conversation', file = mobile && !pages.more && !side && view !== 'conversation' && !!active
  const tab: PhoneTab = pages.more ? 'more' : side || chat ? 'chats' : mode === 'canvas' ? 'canvas' : 'files'
  const crumbs = useUi(s => s.crumbs), over = mobile && !side && !pages.more && view === 'split' && pages.over === 'canvas'
  useBack(chat, () => usePages.setState({ list: true, reading: false }))
  useBack(over, () => setView('conversation'))
  useBackLevels(mobile && !shownBy && !pages.more && tab === 'files' ? Math.max(0, crumbs.length - 1) : 0, () => { const parent = useUi.getState().crumbs.at(-2); if (parent) engine?.flyToId(parent.id) })
  useBack(file, closeFile)
  useBack(mobile && !!skills, hidePages)
  useBack(mobile && !!searchDir, () => setSearchDir(null))
  const tabs = mobile && !chat && !file && !over && !skills && !searchDir
  // The page of a plugin is the project, unless a file, the browser or the canvas is asked for.
  const inside = mobile && !!shownBy && !!kind!.tabs && atItem && !side && !chat && !pages.more
  useBack(inside, () => openItem(null))
  const byTry = !!root && !!tried && !shownBy && !browsing && !preview && view !== 'conversation'
  const byProject = !!root && !!shownBy && !browsing && !preview && view !== 'conversation'
  const visible = !skills && !browsing && mode === 'canvas' && !preview && view !== 'conversation' && !shownBy && !tried
  useEffect(() => {
    if (engine) engine.suspended = !visible
  }, [visible])
  return (
    <PaneLayout view={view} side={side} skills={skills}
      canReference={desktop || cloud.available}
      className={(mobile ? 'phone-on-' + tab + ' ' : '') + (tabs ? 'with-tabs ' : '') + 'wb view-' + view + (skills?' skills-open':'') + (mac ? ' mac' : '') + (!side ? ' collapsed' : '')}
    >
      {side && <Sidebar paths={paths} onRoot={onRoot} onSkills={openSkills} onSettings={(section) => showSettings(section ?? 'general')} onProject={() => { if (window.innerWidth <= 850) hide(); onPick() }} threads={desktop ? { ...agent, sessions: agent.sessions.map(sidebarSession) } : cloud} hide={hide} leave={skills ? hidePages : undefined} query={query} search={search} />}
      {desktop && <PluginHost />}
      {desktop && <UsageFeed />}
      {native && <LoginDialog />}
      {native && <PhoneRequests />}
      {native && <JoinRequests />}
      {phone && <PhoneConnection />}
      {settings && <Settings start={settings} close={() => showSettings(false)} onRoot={onRoot} guide={() => { showSettings(false); hidePages(); startGuide() }} />}
      {native && root && <Guide root={root} open={onPick} />}
      {plugins ? <PluginCenter onRoot={onRoot} /> : usage ? <UsagePage settings={(section) => showSettings(section ?? 'general')} /> : skillCenter&&<SkillCenter close={()=>showSkills(false)}/>}
      {mobile && pages.more && !skills && <PhoneMore paths={paths} onRoot={onRoot} openSkills={openSkills} openSettings={showSettings}
        openSearch={() => { showTab('canvas'); openSearch() }} />}
      <div className="wb-conversation">{desktop ? <AgentWorkspace tools={view !== 'workspace' && conversationTools} recording={recording} /> : <CloudConversation threads={cloud} />}</div>
      <section className="wb-space" aria-label={tr('工作区')}>
        {file && active && dir ? <PhoneFileBar file={active} dir={dir} /> : root && <Tabs back={over || inside || mobile && tab === 'files' && crumbs.length > 1 ? goBack : undefined} onSearch={openSearch} root={root} onPick={onPick} onRoot={onRoot} tools={view === 'workspace' && conversationTools} project={shownBy && { plugin: shownBy, kind: kind! }} />}
        <div className="wb-content">
          {root && shownBy && <ProjectPage key={root.path + '\n' + shownBy.key} root={root} plugin={shownBy} visible={byProject && !skills} />}
          {root && written && !shownBy && <WrittenPage key={root.path + '\n' + written.key} root={root} plugin={written} visible={byTry && !skills} />}
          <CanvasSurface visible={visible || !root}>{children}</CanvasSurface>
          {native && browser !== 'closed' && <BrowserTab onRoot={onRoot} covered={!!settings || skills || usageOpen || (compact && side)} />}
          {dir && !shownBy && !tried && !browsing && mode !== 'canvas' && !preview && <Directory key={dir.path} dir={dir} positions={positions} />}
          {root && draft && <SeedComposer key={draftKey(draft)} draft={draft} setup={native ? () => showSettings('media') : undefined} visible={!browsing && (!preview || draft.tablePath === active?.path) && view !== 'conversation'} />}
          {item?.plugin && listed && !shownBy && !preview && !browsing && <MissingPlugin item={item} />}
          {native && opened && !opened.plugin && !shownBy && !tried && !browsing && view !== 'conversation' && <PluginHint key={'hint:' + opened.path} entry={opened} canvas={!preview && mode === 'canvas'} />}
          {desktop && <PluginLayer active={preview && !browsing ? active : undefined} />}
          {preview && active && !byPlugin && (
            <div className="wb-preview">
              {desktop && active.plugin && <button type="button" className="plugin-return" onClick={() => showPlain(active.path, false)}><Puzzle />{tr('用插件打开')}</button>}
              {isSeed(active) ? (
                <SeedDetail key={active.path} entry={active} />
              ) : isTextual(ordinary!.fileType) ? (
                <CodeView tab={ordinary} />
              ) : (
                <Preview
                  autoPlay={!preview.restored}
                  files={preview.files}
                  index={preview.index}
                  source={source}
                  onIndex={(i) => {
                    useUi.getState().open(preview.files, i)
                    engine?.selectEntry(preview.files[i])
                  }}
                  onClose={mobile ? goBack : () => useUi.getState().set({ preview: null })}
                />
              )}
            </div>
          )}
          {root && searchDir && !browsing && view !== 'conversation' && !skills &&
            <ProjectSearch key={root.path} root={root} dir={searchDir} close={()=>setSearchDir(null)} />}
          {view !== 'conversation' && !mobile && !skills && <Toast onUndo={() => void undoLatest()} />}
        </div>
      </section>
      {desktop && <AppLayer onRoot={onRoot} />}
      {(view === 'conversation' || mobile || skills) && <Toast onUndo={() => void undoLatest()} />}
      {tabs && <PhoneTabs tab={tab} go={showTab} project={shownBy && kind!.title} />}
      {desktop && <FileTask />}
      {/* Last on purpose. Areas that move the window are added up in document order, and a bar after these buttons would take their clicks. */}
      {!side && !mobile && (
        <div className="wb-reopen">
          <button title={tr('展开侧边栏')} onClick={() => compact ? setNarrowSide(true) : changePreferences({ showSessionList: true })}>
            <PanelLeft />
          </button>
          {desktop && !phone && view === 'conversation' && (
            <button title={tr('展开工作区')} onClick={() => setView('split')}>
              <PanelRight />
            </button>
          )}
        </div>
      )}
    </PaneLayout>
  )
}
