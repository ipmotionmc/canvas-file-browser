import { Images, Video, Sparkles } from 'lucide-react'
import { PlaybackImage } from '../PlaybackMedia'
import { nodePath } from '@core/operations'
import type { Controller } from './useReplayController'
import { Dialog } from '../Dialog'
import { basename } from './format'

/** Evidence at the playhead. No submission, retry, or provider adapter is imported. */
export function GenerationHistory({ c }: { c: Controller }) {
  const { state } = c
  const jobs = Object.values(state.generations ?? {}).reverse()
  if (!jobs.length) return null
  const active = jobs.filter((j) => ['preparing', 'submitted', 'running'].includes(j.state))
  const status =
    active.length === 1
      ? active[0].phase
      : active.length > 1
        ? `${active.length} 个任务生成中`
        : `${jobs.length} 个生成任务`
  const files = new Map(
    Object.values(state.nodes)
      .filter((n) => !n.deleted && n.kind === 'file')
      .map((n) => [nodePath(state, n.id), n])
  )
  const link = (path: string, hash?: string) => {
    // A reference may have been renamed or replaced since submission. Bind it
    // to the original bytes, restricted to versions already at the playhead.
    const matches = (v: string) =>
      !state.versions[v].unavailable && (!hash || state.versions[v].resourceId === hash)
    const named = files.get(path)
    const n = named?.versionIds.some(matches)
      ? named
      : hash
        ? [...files.values()].find((node) => node.versionIds.some(matches))
        : undefined
    const version = n?.versionIds.findLast(matches)
    if (!n || !version) return <span>{basename(path)} · 未收录对应版本</span>
    const asset = c.bundle.resources[state.versions[version].resourceId]
    return (
      <button
        className="generation-asset"
        onClick={() =>
          c.browseFile({ state, viewer: { nodeId: n.id, versionId: version }, label: '生成记录' })
        }
      >
        {asset.mime.startsWith('image/') ? (
          <PlaybackImage src={c.urls.get(asset.id)} alt="" />
        ) : (
          <Video size={16} />
        )}
        {basename(path)}
      </button>
    )
  }
  return (
    <>
      <button className="generation-summary" onClick={() => c.openPanel('generations')} title="查看生成记录">
        <Sparkles size={14} />
        <span>{status}</span>
      </button>
      {c.panel === 'generations' && (
        <Dialog title="生成记录" onClose={c.closeFiles} className="generation-log">
          {jobs.map((j) => {
            const r = j.recipe,
              Mark = j.kind === 'image' ? Images : Video
            return (
              <article key={j.jobId}>
                <header>
                  <Mark size={17} />
                  <strong>{basename(j.outputPath)}</strong>
                  <small>{j.phase}</small>
                </header>
                {r && (
                  <>
                    <small>
                      {[r.model, r.ratio, r.size, r.seconds && r.seconds + ' 秒'].filter(Boolean).join(' · ')}
                    </small>
                    <p>{r.prompt}</p>
                    {!!r.references.length && (
                      <div>
                        <b>参考</b>
                        {r.references.map((ref, i) => (
                          <div key={i}>{link(ref.path, ref.hash)}</div>
                        ))}
                      </div>
                    )}
                  </>
                )}
                {j.state === 'succeeded' && (
                  <div>
                    <b>结果</b>
                    {link(j.outputPath, j.outputHash)}
                  </div>
                )}
              </article>
            )
          })}
        </Dialog>
      )}
    </>
  )
}
