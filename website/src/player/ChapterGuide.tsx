import { Clapperboard, FileJson, FileText, Image, Play, Table2 } from 'lucide-react'
import type { Controller } from './useReplayController'
import { formatTime } from './format'
import '../styles/chapters.css'

export function ChapterGuide({ c, id }: { c: Controller; id: string }) {
  const shot = c.previews.find((s) => s.id === id)
  const file = shot && c.finalState.versions[shot.versionId]
  const mime = file && c.bundle.resources[file.resourceId]?.mime
  const video = mime?.startsWith('video/')
  const poster = shot && c.chapterImages?.[id]
  const csv = file && /\.(csv|tsv)$/i.test(file.path)
  const json = file && /\.json$/i.test(file.path)
  const Mark =
    !shot || video ? Clapperboard : !shot.document ? Image : csv ? Table2 : json ? FileJson : FileText
  const caption = !shot
    ? c.chapters[0]?.id === id
      ? '开场'
      : '章节'
    : shot === c.finale
      ? '成片'
      : video
        ? '试拍'
        : !shot.document
          ? '图片'
          : csv
            ? '表格'
            : json
              ? 'JSON'
              : '文档'
  return (
    <div className="chapter-art" aria-hidden>
      <div className="chapter-symbol">
        <Mark size={21} />
        <small>{caption}</small>
      </div>
      {poster && (
        <img
          key={poster}
          src={poster}
          loading="lazy"
          alt=""
          onError={(e) => {
            e.currentTarget.hidden = true
          }}
        />
      )}
      {video && poster && (
        <i>
          <Play size={10} fill="currentColor" />
        </i>
      )}
    </div>
  )
}

export function TimelineHint({ c, fraction }: { c: Controller; fraction: number }) {
  const time = fraction * c.duration
  const chapter = c.chapters.findLast((m) => m.time <= time)
  const illustrated = !!chapter && c.previews.length > 0
  const place = { left: 'clamp(var(--tip-half), ' + fraction * 100 + '%, 100% - var(--tip-half))' }
  return (
    <div className="time-preview" data-art={illustrated} style={place} aria-hidden>
      {illustrated && <ChapterGuide c={c} id={chapter.id} />}
      <div>
        <time>{formatTime(time)}</time>
        {illustrated && c.chapterImages?.[chapter.id] && <small>章节封面</small>}
        {chapter && <strong>{chapter.title}</strong>}
      </div>
    </div>
  )
}
