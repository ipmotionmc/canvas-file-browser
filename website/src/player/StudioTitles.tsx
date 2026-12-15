import { ArrowUpRight, LayoutGrid, Play } from 'lucide-react'
import { useEffect } from 'react'
import { formatTime } from './format'
import type { Controller } from './useReplayController'
import '../styles/studio-titles.css'

export function Opening({ c, until, firstFile }: { c: Controller; until: number; firstFile: number }) {
  const project = c.state.nodes[c.state.rootId].name
  const direction = c.chapters[0]?.title
  const out = Math.min(1, Math.max(0, (until - c.time) / 480))
  const enter = Math.min(1, c.time / 850)
  return (
    <div className="studio-opening" style={{ '--enter': enter, '--leave': out } as React.CSSProperties}>
      <div className="viewfinder">
        <span className="studio-kicker">创作手记</span>
        <h2>{project}</h2>
        {direction && direction !== project && <p>{direction}</p>}
      </div>
      {firstFile - c.time > 2000 && (
        <button onClick={() => c.seek(firstFile)} aria-label="跳到第一个文件">
          跳到第一个文件 <ArrowUpRight size={14} />
        </button>
      )}
    </div>
  )
}

/** Only after the last video frame. The still is from an already shown shot. */
export function Closing({ c, explore }: { c: Controller; explore: () => void }) {
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !c.panel && !c.inspection && !e.defaultPrevented) explore()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [c.panel, c.inspection, explore])
  const film = c.finale!
  const shot = c.previews.findLast((p) => {
    const version = c.finalState.versions[p.versionId]
    return (
      version &&
      !c.finalState.nodes[version.nodeId]?.deleted &&
      c.bundle.resources[version.resourceId]?.mime.startsWith('image/')
    )
  })
  const still = shot && c.urls.get(c.finalState.versions[shot.versionId].resourceId)
  const project = c.finalState.nodes[c.finalState.rootId].name
  return (
    <section className="studio-closing" aria-label="放映结束">
      {still && <img alt="" src={still} />}
      <div className="closing-copy">
        <div className="studio-kicker">
          放映结束 <i /> {formatTime(film.end - film.start)}
        </div>
        <h2>{project}</h2>
        <p>{c.chapters[0]?.title}</p>
        <div className="closing-actions">
          <button onClick={() => c.seek(film.start, true)}>
            <Play size={15} fill="currentColor" />
            重看成片
          </button>
          <button onClick={explore}>
            <LayoutGrid size={15} />
            探索画布
          </button>
        </div>
      </div>
    </section>
  )
}
