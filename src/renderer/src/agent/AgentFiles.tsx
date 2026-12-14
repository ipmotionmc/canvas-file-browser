import { useT } from '../preferences/i18n'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, ChevronDown, FileSpreadsheet, FileText, Film, Image, Play, Scan, Sprout } from 'lucide-react'
import type { AgentSession } from '@core/agent'
import { fileTypeOf } from '@core/types'
import { directorySource, host } from '../sources/runtime'
import { useUi } from '../ui/store'
import { previewAgentFile, viewAgentFile } from './actions'
import { orderedChanges, relativeName, sessionTimeline } from './timeline'

export function FileMark({ path, name }: { path?: string; name: string }) {
  const node = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState('')
  const root = useUi((s) => s.root)
  const type = fileTypeOf(name)
  const Mark =
    type === 'video'
      ? Film
      : type === 'image'
        ? Image
        : type === 'audio'
          ? AudioLines
          : /\.seed\.json$/i.test(name)
            ? Sprout
            : /\.(csv|tsv|xlsx?)$/i.test(name)
              ? FileSpreadsheet
              : FileText
  useEffect(() => {
    setUrl('')
    if (!root || !node.current || !path || (type !== 'video' && type !== 'image')) return
    let disposed = false,
      object = ''
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || disposed) return
      observer.disconnect()
      void host
        .resolve(path)
        .then(async (r) => {
          if (disposed || !r.inRoot || r.hidden || r.entry?.kind !== 'file' || r.entry.fileType !== type) return
          const blob = await directorySource.thumbnail(r.entry, 128)
          if (blob && !disposed) {
            object = URL.createObjectURL(blob)
            setUrl(object)
          }
        })
        .catch(() => {}) // Keep the type icon if a thumbnail is unavailable.
    })
    observer.observe(node.current)
    return () => {
      disposed = true
      observer.disconnect()
      if (object) URL.revokeObjectURL(object)
    }
  }, [path, type, root])
  return (
    <span className="result-mark" ref={node} data-kind={Mark === FileSpreadsheet ? 'table' : type} aria-hidden>
      {url ? <img src={url} alt="" /> : <Mark />}
      {type === 'video' && url && <Play fill="currentColor" />}
    </span>
  )
}

export function AgentFileRow({
  path,
  name,
  caption,
  extra,
  locate,
  active,
}: {
  path?: string
  name: string
  caption: ReactNode
  extra?: ReactNode
  locate?: () => void
  active?: boolean
}) {
  const tr = useT()
  return (
    <div className="result-row" aria-current={active || undefined}>
      <button
        className="result-main"
        disabled={!path}
        title={path}
        aria-label={path ? tr('预览') + ' ' + name : name}
        onClick={() => path && void previewAgentFile(path)}
      >
        <FileMark name={name} path={path} />
        <span className="result-label">
          <strong>{name}</strong>
          <small>{caption}</small>
        </span>
      </button>
      {extra}
      {path && (
        <button
          className="result-action"
          title={tr('在画布中定位')}
          aria-label={tr('在画布中定位') + ' ' + name}
          onClick={locate ?? (() => void viewAgentFile({ path, name, kind: 'modified' }))}
        >
          <Scan />
        </button>
      )}
    </div>
  )
}

export function Deliveries({ session }: { session: AgentSession }) {
  const tr = useT()
  const [expanded, expand] = useState(false)
  const files = orderedChanges(session)
  const { sequencePaths } = sessionTimeline(session)
  const initial = files.filter((f) => f.kind !== 'added' || !sequencePaths.has(f.path)).slice(0, 3)
  const more = files.length - initial.length
  return (
    <section className="result-files" aria-label={tr('本轮目录变化')}>
      <header>
        <strong>{tr('本轮目录变化')}</strong>
        <span>{files.length} {' ' + tr('项')}</span>
      </header>
      <div className="result-list">
        {(expanded ? files : initial).map((file) => {
          const relative = relativeName(session.cwd, file.path)
          const folder = relative.slice(0, Math.max(0, relative.lastIndexOf('/')))
          return (
            <AgentFileRow
              key={file.path}
              path={file.kind === 'deleted' ? undefined : file.path}
              name={file.name}
              caption={[{ added: tr('新增'), modified: tr('修改'), deleted: tr('已删除') }[file.kind], folder]
                .filter(Boolean)
                .join(' · ')}
            />
          )
        })}
      </div>
      {more > 0 && (
        <button className="result-more" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? tr('收起') : initial.length ? tr('查看其余') + ' ' + more + ' ' + tr('项') : tr('展开文件清单')}
          <ChevronDown />
        </button>
      )}
      {session.changesNote && <p>{session.changesNote}</p>}
    </section>
  )
}
