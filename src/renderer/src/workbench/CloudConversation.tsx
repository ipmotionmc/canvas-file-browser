import { useT } from '../preferences/i18n'
import { ProjectTasks } from './ProjectTasks'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CreativeMessage } from './CreativeMessage'
import { useUi } from '../ui/store'
import { CreativeWelcome } from './CreativeWelcome'
import { CreativeComposer } from './CreativeComposer'
import { ArrowDown, PanelLeftClose, PanelRightClose, PanelRightOpen } from 'lucide-react'
import type { Entry } from '@core/types'
import { imageMentions } from '@core/creative'
import { CLOUD_ROOT, type ConversationSummary, type SavedMessage } from '@core/cloud'
import { usePreferences } from '../preferences/store'
import { useAgent } from '../agent/store'
import { rpc } from '../sources/cloud'
import { toast } from '../ui/ops'

export function useCloudThreads(enabled: boolean) {
  const [available, setAvailable] = useState(false)
  const [sessions, setSessions] = useState<ConversationSummary[]>([])
  const root = useUi(s => s.root)
  const path = root?.path
  const [recentProjects, setRecentProjects] = useState<string[]>([CLOUD_ROOT])
  useEffect(() => {
    if (!enabled || !root) return
    let live = true
    setRecentProjects(previous => [...new Set([root.path, ...previous])].slice(0, 10))
    void rpc('root').then(home => {
      if (!live) return
      try {
        sessionStorage.setItem('canvas-project', JSON.stringify({ home: home.id, id: root.id, path: root.path }))
      } catch { /* Browsing works without a persisted bookmark. */ }
    }).catch(() => {})
    return () => { live = false }
  }, [enabled, root])
  const [selection, setSelection] = useState<Record<string, string | null>>({})
  const select = (id: string | null, owner = path) => {
    if (owner) setSelection(previous => ({ ...previous, [owner]: id }))
  }
  const projectSessions = sessions.filter(s => (s.projectRoot ?? CLOUD_ROOT) === path)
  const current = path ? selection[path] : null
  const activeId = current === undefined ? projectSessions[0]?.id ?? null
    : projectSessions.some(s => s.id === current) ? current : null
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(false)
  const [retry, refresh] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let live = true
    setError(false)
    Promise.all([rpc('conversations'), rpc('agentAvailable')]).then(
      ([items, canRun]) => {
        if (!live) return
        setAvailable(canRun)
        setSessions(items)
        setLoaded(true)
      },
      () => {
        if (live) setError(true)
      }
    )
    return () => {
      live = false
    }
  }, [enabled, retry])
  const [offline, setOffline] = useState(false)
  const tracking = available && sessions.some((s) => s.status === 'running')
  const [submitted, onSubmit] = useState(0)
  useEffect(() => {
    if (!tracking) {
      setOffline(false)
      return
    }
    let live = true
    let version = 0
    let timer: ReturnType<typeof setTimeout>
    const stream = new EventSource('/api/creativeEvents')
    const schedule = (delay: number) => {
      clearTimeout(timer)
      timer = setTimeout(sync, delay)
    }
    async function sync() {
      const n = ++version
      try {
        const data = await rpc('conversations')
        if (!live || n !== version) return
        setOffline(false)
        setSessions(data)
        if (stream.readyState !== EventSource.OPEN) schedule(3000)
      } catch {
        if (!live || n !== version) return
        setOffline(true)
        schedule(3000)
      }
    }
    stream.onmessage = () => schedule(40)
    // Fall back to reading the durable state if the stream is interrupted.
    stream.onerror = () => schedule(250)
    schedule(1500)
    return () => {
      live = false
      stream.close()
      clearTimeout(timer)
    }
  }, [tracking, submitted])
  const saved = (id: string | null, next: ConversationSummary) => {
    onSubmit((n) => n + 1)
    setSessions((items) => [next, ...items.filter((item) => item.id !== next.id)])
    if (path) setSelection(previous => (previous[path] === undefined || previous[path] === id)
      ? { ...previous, [path]: next.id } : previous)
  }
  return {
    available,
    sessions: sessions.map(session => session.projectRoot ? session : { ...session, projectRoot: CLOUD_ROOT }),
    recentProjects,
    offline,
    activeId,
    select,
    loaded,
    saved,
    error,
    retry: () => refresh((n) => n + 1),
  }
}

type CloudThreads = ReturnType<typeof useCloudThreads>

export function CloudConversation({ threads }: { threads: CloudThreads }) {
  const tr = useT()
  const { sessions, activeId, loaded, error, available } = threads
  const selected = sessions.find((s) => s.id === activeId)
  const running = selected?.status === 'running'
  const root = useUi(s => s.root)
  const dir = useUi((s) => s.navigation.dir ?? s.root)
  const follow = useRef(true)
  const sending = useRef(false)
  const pending = useRef<{ key: string; request: string } | undefined>(undefined)
  const [unseen, setUnseen] = useState(false)
  const view = useAgent((s) => s.view)
  const setView = useAgent((s) => s.setView)
  const title = sessions.find((s) => s.id === activeId)?.title ?? tr('新建会话')
  const [drafts, setDrafts] = useState<Record<string, { text: string; file?: Entry }>>({})
  const [saving, setSaving] = useState(false)
  const [version, refresh] = useState(0)
  const [log, setLog] = useState<{ id: string; rows: SavedMessage[] | null }>()
  const scroller = useRef<HTMLDivElement>(null)
  const key = activeId ?? 'new:' + root?.id
  const draft = drafts[key]?.text ?? ''
  const attached = drafts[key]?.file
  const edit = (text: string, file?: Entry) =>
    setDrafts((d) => {
      const prior = d[key]?.file
      const bound = file ?? (prior && imageMentions(text)[0]?.name === prior.name ? prior : undefined)
      return { ...d, [key]: { text, file: bound } }
    })
  const rows = activeId && log?.id === activeId ? log.rows : undefined

  useEffect(() => {
    if (!activeId) return
    let live = true
    rpc('messages', activeId).then(
      (rows) => {
        if (live) setLog({ id: activeId, rows })
      },
      () => {
        if (live) setLog({ id: activeId, rows: null })
      }
    )
    return () => {
      live = false
    }
  }, [activeId, version, selected?.updatedAt, selected?.status, selected?.activity])
  useEffect(() => {
    follow.current = true
    setUnseen(false)
  }, [activeId])
  useLayoutEffect(() => {
    if (!activeId) {
      if (scroller.current) scroller.current.scrollTop = 0
      return
    }
    if (scroller.current && follow.current) scroller.current.scrollTop = scroller.current.scrollHeight
    else if (!follow.current) setUnseen(true)
  }, [activeId, rows, view])

  const insert = (text: string) => {
    edit(draft.trim() && draft !== text ? draft.trimEnd() + '\n' + text : text)
    document.getElementById('agent-prompt')?.focus()
  }
  useEffect(()=>{
    const apply=(e:Event)=>insert((e as CustomEvent<string>).detail)
    window.addEventListener('app:apply-skill',apply)
    return ()=>window.removeEventListener('app:apply-skill',apply)
  },[key,draft])
  const save = async () => {
    if (!root || !loaded || saving || running || sending.current || !draft.trim() || (available && !dir)) return
    sending.current = true
    follow.current = true
    setSaving(true)
    try {
      const {replyLanguage} = usePreferences.getState().settings
      const identity = JSON.stringify([activeId, root.id, dir?.path, draft, attached?.id, replyLanguage])
      if (pending.current?.key !== identity) pending.current = { key: identity, request: crypto.randomUUID() }
      const result = available
        ? await rpc('creativeTurn', activeId, draft, dir!.path, pending.current.request, attached?.id ?? null, root.path, replyLanguage === 'auto' ? undefined : replyLanguage)
        : await rpc('saveMessage', activeId, draft, root.path)
      pending.current = undefined
      threads.saved(activeId, result)
      edit('')
      refresh((n) => n + 1)
    } catch (e) {
      toast(e instanceof Error ? e.message : tr('会话保存失败，请重试'), { kind: 'bad' })
    } finally {
      sending.current = false
      setSaving(false)
    }
  }
  return (
    <section className="agent-panel cloud-conversation" aria-label={tr('Agent 对话')}>
      <header className="wb-heading">
        <strong title={title}>{title}</strong>
        {view === 'conversation' && <ProjectTasks />}
        <button
          title={view === 'split' ? tr('收起工作区') : tr('显示工作区')}
          onClick={() => setView(view === 'split' ? 'conversation' : 'split')}
        >
          {view === 'split' ? <PanelRightClose /> : <PanelRightOpen />}
        </button>
        <button title={tr('收起 Agent 对话')} onClick={() => setView('workspace')}>
          <PanelLeftClose />
        </button>
      </header>
      <div
        className={'agent-messages' + (!activeId ? ' empty-chat' : '')}
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 45
          if (follow.current) setUnseen(false)
        }}
      >
        {error ? (
          <button onClick={threads.retry}>{tr('会话读取失败，重试')}</button>
        ) : !loaded || (activeId && rows === undefined) ? (
          <p>{tr('正在读取会话…')}</p>
        ) : activeId ? (
          rows === null ? (
            <button onClick={() => refresh((n) => n + 1)}>{tr('消息读取失败，重试')}</button>
          ) : (
            rows?.map((row) => <CreativeMessage key={row.id} row={row} reuse={insert} />)
          )
        ) : (
          <CreativeWelcome available={available} insert={insert} />
        )}
      </div>
      {unseen && (
        <button
          className="creative-latest"
          onClick={() => {
            follow.current = true
            setUnseen(false)
            if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
          }}
        >
          <ArrowDown /> {tr('最新消息')}</button>
      )}
      <CreativeComposer
        key={key}
        draft={draft}
        attached={attached}
        edit={edit}
        dir={dir}
        available={available}
        activeId={activeId}
        disabled={!loaded || saving || error}
        saving={saving}
        running={running}
        offline={threads.offline}
        save={save}
      />
    </section>
  )
}
