import { useMemo, useState } from 'react'
import { FileAudio2, FileCode2, FileText, FileVideo, Image, Search, Table2 } from 'lucide-react'
import { nodePath, presentationAt } from '@core/operations'
import { fileTypeOf } from '@core/types'
import { Dialog } from '../Dialog'
import { openingSequence } from './arrivals'
import { viewerFile } from './format'
import type { Controller } from './useReplayController'

type Scope = 'initial' | 'current' | 'final'
const scopes: Record<Scope, string> = { initial: '起始目录', current: '当前时刻', final: '最终文件' }
export function ProjectFiles({ c }: { c: Controller }) {
  const [scope, setScope] = useState<Scope>(c.panel === 'current-files' ? 'current' : 'final')
  const [query, setQuery] = useState('')
  const base = useMemo(() => c.timeline.atSequence(openingSequence(c.bundle)), [c.timeline, c.bundle])
  const state = scope === 'initial' ? base : scope === 'current' ? c.state : c.finalState
  const files = useMemo(() => {
    const nodes =
      scope === 'final'
        ? c.finalFiles
        : Object.values(state.nodes).filter((n) => n.kind === 'file' && !n.deleted)
    return nodes.map((n) => ({
      n,
      path: nodePath(state, n.id),
      version: state.versions[n.versionIds.at(-1)!],
    }))
  }, [state, scope, c.finalFiles])
  const matches = files.filter(({ path }) => path.toLowerCase().includes(query.trim().toLowerCase()))
  function open(id: string) {
    if (scope === 'final') return c.viewFinal(id)
    if (scope === 'initial') c.seek(presentationAt(c.segments, base.at))
    c.inspect(viewerFile(state, id))
    c.setPanel(null)
  }
  return (
    <Dialog title="项目文件" className="files-panel" onClose={() => c.setPanel(null)}>
      <div className="file-scopes">
        {(Object.keys(scopes) as Scope[]).map((key) => (
          <button key={key} aria-pressed={scope === key} onClick={() => setScope(key)}>
            {scopes[key]}
          </button>
        ))}
      </div>
      <label className="file-query">
        <Search size={15} />
        <input
          type="search"
          placeholder="搜索文件名或路径"
          aria-label="搜索文件名或路径"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
        <small>{matches.length} 项</small>
      </label>
      <div className="deliverable-links" key={scope}>
        {!matches.length && <p>{query ? '未找到匹配的文件' : '这时还没有文件'}</p>}
        {matches.map(({ n, path, version }) => {
          const type = fileTypeOf(n.name)
          const Mark =
            type === 'code'
              ? FileCode2
              : type === 'audio'
                ? FileAudio2
                : type === 'image'
                  ? Image
                  : type === 'video'
                    ? FileVideo
                    : /\.(csv|tsv)$/i.test(n.name)
                      ? Table2
                      : FileText
          const original = base.nodes[n.id]?.versionIds.at(-1) === version.id
          return (
            <button key={n.id} onClick={() => open(n.id)} title={path}>
              <Mark size={17} />
              <span>{path}</span>
              <small>
                {version.unavailable
                  ? '仅记录位置'
                  : original
                    ? '起始文件'
                    : n.versionIds.length > 1
                      ? n.versionIds.length + ' 个版本'
                      : '新增'}
              </small>
            </button>
          )
        })}
      </div>
      <p>
        {scope === 'current'
          ? '预览不会改变播放位置。'
          : scope === 'initial'
            ? '打开文件将回到创作开始时。'
            : '打开文件将跳到回放结尾。'}
      </p>
    </Dialog>
  )
}
