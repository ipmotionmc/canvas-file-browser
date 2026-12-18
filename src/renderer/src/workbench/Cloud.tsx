import { useT } from '../preferences/i18n'
import { createContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, Cloud, X } from 'lucide-react'
import type { Entry } from '@core/types'
import { request, rpc } from '../sources/cloud'
import { useUi } from '../ui/store'
import { toast } from '../ui/ops'
import { engine } from '../App'

export const LocalPreview = createContext(false)
export function CloudLogin({ children }: { children: ReactNode }) {
  const tr = useT()
  const [local, setLocal] = useState(false)
  const [ready, setReady] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    request<{ local?: boolean }>('session').then(
      (session) => {
        setLocal(!!session.local)
        setReady(true)
      },
      () => setReady(false)
    )
  }, [])
  if (ready) return <LocalPreview.Provider value={local}>{children}</LocalPreview.Provider>
  return (
    <main className="cloud-login">
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const key = new FormData(e.currentTarget).get('key')
          try {
            await request('login', String(key))
            setReady(true)
          } catch (e) {
            setError(String(e))
          }
        }}
      >
        <Cloud size={26} color="#3378ef" />
        <h1>{tr('云端工作区')}</h1>
        {ready === null ? (
          tr('正在连接…')
        ) : (
          <>
            <input
              type="password"
              autoComplete="current-password"
              autoFocus
              required
              name="key"
              placeholder={tr('输入工作区访问密钥')}
              aria-label={tr('工作区访问密钥')}
            />
            {error && <p role="alert">{error}</p>}
            <button>{tr('进入工作区')}</button>
          </>
        )}
      </form>
    </main>
  )
}

export function CloudNotes({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const tr = useT()
  const [items, setItems] = useState<{ time: number; text: string }[]>([])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)
  const [version, refresh] = useState(0)
  const log = useRef<HTMLDivElement>(null)
  const draft = drafts[entry.id] ?? ''
  useEffect(() => {
    let live = true
    setItems([])
    rpc('notes', entry.path).then(
      (r) => {
        if (live) setItems(r)
      },
      () => toast(tr('无法读取笔记'))
    )
    return () => {
      live = false
    }
  }, [entry.path, version])
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [items])
  return (
    <>
      <header className="wb-heading">
        <strong>{entry.name} · 笔记</strong>
        <button title={tr('关闭笔记')} onClick={onClose}>
          <X />
        </button>
      </header>
      <div className="notes-log" ref={log}>
        {!items.length && (
          <div className="notes-empty">
            <Cloud size={27} />
            <h2>为{entry.kind === 'file' ? tr('文件') : tr('目录')}{tr('添加笔记')}</h2>{tr('笔记保存在云端，随文件一起移动。')}</div>
        )}
        {items.map((item, i) => (
          <article key={i}>
            <small>{new Date(item.time).toLocaleString()}</small>
            <p>{item.text}</p>
          </article>
        ))}
      </div>
      <form
        className="note-form"
        onSubmit={async (e) => {
          e.preventDefault()
          setSending(true)
          try {
            await rpc('addNote', entry.path, draft.trim())
            setDrafts((d) => ({ ...d, [entry.id]: '' }))
            refresh((v) => v + 1)
          } catch {
            toast(tr('笔记保存失败，请重试'))
          } finally {
            setSending(false)
          }
        }}
      >
        <textarea
          value={draft}
          disabled={sending}
          maxLength={10000}
          placeholder={tr('写下想法或待办…')}
          onChange={(e) => setDrafts({ ...drafts, [entry.id]: e.target.value })}
        />
        <button disabled={sending || !draft.trim()} aria-label={tr('保存笔记')}>
          <ArrowUp />
        </button>
      </form>
    </>
  )
}

export function TrashBin({ onClose }: { onClose: () => void }) {
  const tr = useT()
  const [items, setItems] = useState<Entry[]>([])
  useEffect(() => {
    rpc('removed').then(setItems, () => toast('无法读取回收站'))
  }, [])
  return (
    <section className="trash-list">
      <header className="wb-heading">
        <strong>{tr('回收站')}</strong>
        <button title={tr('关闭')} onClick={onClose}>
          <X />
        </button>
      </header>
      {!items.length && <p>{tr('回收站为空')}</p>}
      {items.map((file) => (
        <div key={file.id}>
          <span title={file.path}>{file.name}</span>
          <button
            onClick={async () => {
              try {
                const result = await rpc('restore', file.id)
                if (!result.ok) throw Error(result.error)
                setItems(items.filter((it) => it.id !== file.id))
                await engine?.refreshLoaded()
                useUi.getState().set({ refresh: useUi.getState().refresh + 1 })
              } catch (e) {
                toast(String(e))
              }
            }}
          >
            {tr('还原')}</button>
        </div>
      ))}
    </section>
  )
}
