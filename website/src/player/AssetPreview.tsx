import { useState } from 'react'
import { ArrowUpRight, Clapperboard, Volume2, VolumeX, X } from 'lucide-react'
import { basename } from './format'
import { PreviewMedia } from './FileViewer'
import type { Controller } from './useReplayController'
import '../styles/asset-preview.css'

/** Presentation only. A manual file view or a recorded interaction always takes priority. */
export function AssetPreview({ c }: { c: Controller }) {
  const [sound, setSound] = useState(false)
  const current = c.preview
  if (!current) return null
  const version = c.state.versions[current.versionId]
  if (!version || version.unavailable || c.state.nodes[version.nodeId]?.deleted) return null
  const resource = c.bundle.resources[version.resourceId]
  const video = resource.mime.startsWith('video/')
  const src = c.urls.get(resource.id)
  const elapsed = c.time - current.start
  const duration = current.end - current.start
  const skip = () => c.seek(current.end, c.playing)
  return (
    <section className="asset-preview" aria-label={'作品特写 · ' + current.label} key={current.id}>
      <div className="asset-stage">
        {video ? (
          <PreviewMedia
            video
            playing={c.playing}
            sound={sound}
            presentation
            src={src}
            clock={{ time: (current.offset + elapsed) / 1000, speed: c.speed }}
          />
        ) : (
          <img src={src} alt={basename(version.path)} />
        )}
      </div>
      <header>
        <Clapperboard size={15} aria-hidden />
        <span>作品特写</span>
        <strong>{current.label}</strong>
        <button type="button" aria-label="跳过特写" title="跳过特写" onClick={skip}>
          <X size={17} />
        </button>
      </header>
      <footer>
        <button
          className="asset-filename"
          type="button"
          title={'打开 ' + version.path}
          onClick={() => c.inspect({ nodeId: version.nodeId, versionId: version.id })}
        >
          <span>{basename(version.path)}</span>
          <ArrowUpRight size={14} />
        </button>
        {video && (
          <button
            type="button"
            aria-label={sound ? '静音' : '播放原声'}
            title={sound ? '静音' : '播放原声'}
            onClick={() => setSound(!sound)}
          >
            {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}
          </button>
        )}
      </footer>
      <div className="asset-progress">
        <div style={{ transform: 'scaleX(' + elapsed / duration + ')' }} />
      </div>
    </section>
  )
}
