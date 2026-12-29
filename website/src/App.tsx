import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { browserMedia, type ReplayMedia } from './replayMedia'
import { CircleAlert, FolderOpen, FileJson } from 'lucide-react'
import { parseReplay, verifyResources, type ReplayBundle } from '@core/operations'
import { MAX_REPLAY_FILE_BYTES } from '@core/replay/limits'
import { brandedTitle } from '@core/brand'
import { CASES, shareOnly, type ReplayCase } from './cases'
import { embedded } from './config'
import { Gallery } from './Gallery'
import { Dialog } from './Dialog'
import { PhoneViewport, phoneSession } from './PhoneViewport'

class PlayerLoadError extends Error {}
const loadPlayer = () =>
  import('./player/ReplayExperience').catch((cause) => {
    throw new PlayerLoadError('播放器加载失败。请检查网络并刷新页面后重试。', { cause })
  })
const Experience = lazy(async () => ({ default: (await loadPlayer()).Experience }))
const query = new URLSearchParams(location.search)
const requested = shareOnly ? null : query.get('replay')
const initialCase = CASES.find((c) => c.id === query.get('case')) ?? CASES[0]
const HOME_TITLE = '把文件夹摊开，就是一张画布'
export type StartMode = 'play' | 'film' | 'ready' | { resumeAt: number }
type Source = ReplayCase | string | File
type Loaded = { bundle: ReplayBundle; media: ReplayMedia; source: Source; start: StartMode }

async function readBundle(source: Source, signal: AbortSignal, files?: Map<string, File>) {
  let blob: Blob
  if (source instanceof File) blob = source
  else {
    const name = typeof source === 'string' ? source : source.file
    if (!/^[A-Za-z0-9._-]+\.canvas-replay\.json$/.test(name)) throw new Error('回放包文件名无效')
    const response = await fetch(import.meta.env.BASE_URL + name, { signal })
    if (!response.ok) throw new Error('未找到回放包，请检查链接或重新导入。')
    blob = await response.blob()
  }
  if (blob.size > MAX_REPLAY_FILE_BYTES) throw new Error('回放 JSON 清单不能超过 96 MiB')
  const text = await blob.text()
  signal.throwIfAborted()
  const media = browserMedia(files, signal)
  const bundle = parseReplay(JSON.parse(text), { allowExternal: !!files || !(source instanceof File) })
  await verifyResources(bundle.resources, media.verify)
  return { bundle, media }
}

function updateCase(item: ReplayCase) {
  const url = new URL(location.href)
  url.searchParams.delete('replay')
  url.searchParams.set('case', item.id)
  history.replaceState(null, '', url)
}

function playerLoading() {
  return (
    <div className="loading-screen">
      <i className="spinner" />
    </div>
  )
}

export function App() {
  if (phoneSession) {
    return (
      <Suspense fallback={playerLoading()}>
        <Experience {...phoneSession.props} />
      </Suspense>
    )
  }
  return <Site />
}

function Site() {
  const [item, setItem] = useState(initialCase)
  const [loaded, setLoaded] = useState<Loaded>()
  const [loading, setLoading] = useState(embedded || !!requested)
  const [error, setError] = useState<string | PlayerLoadError>('')
  const [importing, setImporting] = useState(false)
  const [atWork, setAtWork] = useState(query.has('case'))
  const folderInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  const select = (next: ReplayCase) => {
    setItem(next)
    updateCase(next)
  }
  const cancel = () => {
    request.current?.abort()
    setLoading(false)
  }
  async function open(source: Source, start: StartMode, files?: Map<string, File>) {
    request.current?.abort()
    setImporting(false)
    const controller = new AbortController()
    request.current = controller
    setError('')
    setLoading(true)
    try {
      const [data] = await Promise.all([readBundle(source, controller.signal, files), loadPlayer()])
      if (controller.signal.aborted) return
      setLoaded({ ...data, source, start })
      window.scrollTo(0, 0)
    } catch (e) {
      if (controller.signal.aborted) return
      if (e instanceof PlayerLoadError) setError(e)
      else if (e instanceof SyntaxError) setError('请选择有效的 .canvas-replay.json 回放包。')
      else setError(e instanceof Error ? e.message : '无法打开回放包')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }
  useEffect(() => {
    if (embedded || requested) void open(requested ?? initialCase, 'ready')
    return () => request.current?.abort()
  }, [])
  useEffect(() => {
    document.title = brandedTitle(loaded ? loaded.bundle.title : HOME_TITLE)
  }, [loaded])
  const home = () => {
    setAtWork(true)
    setLoaded(undefined)
    setError('')
    select(item)
  }
  const pick = () => setImporting(true)
  const player = loaded && {
    initialBundle: loaded.bundle,
    media: loaded.media,
    start: loaded.start,
    onExit: home,
    item: typeof loaded.source === 'string' || loaded.source instanceof File ? undefined : loaded.source,
    filename: typeof loaded.source === 'string' ? loaded.source : undefined,
  }
  return (
    <div className={'site' + (embedded ? ' is-embedded' : '')}>
      <input
        hidden
        ref={fileInput}
        type="file"
        accept=".json"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void open(file, 'ready')
          e.target.value = ''
        }}
      />
      <input
        hidden
        type="file"
        multiple
        ref={folderInput}
        {...{ webkitdirectory: '' }}
        onChange={(e) => {
          const files = new Map(
            Array.from(e.currentTarget.files ?? []).map((f) => [
              f.webkitRelativePath.split('/').slice(1).join('/'),
              f,
            ])
          )
          e.currentTarget.value = ''
          if (!files.size) return
          const manifests = [...files].filter(
            ([path]) => !path.includes('/') && path.endsWith('.canvas-replay.json')
          )
          if (manifests.length !== 1) {
            setImporting(false)
            setError('请选择只包含一份 .canvas-replay.json 清单和 replay-media 素材目录的回放文件夹')
            return
          }
          void open(manifests[0][1], 'ready', files)
        }}
      />
      {importing && (
        <Dialog title="导入回放" onClose={() => setImporting(false)}>
          <p>仅在本机读取，不会上传。含独立素材时，请选择整个回放文件夹。</p>
          <div className="embed-actions">
            <button className="primary" onClick={() => folderInput.current?.click()}>
              <FolderOpen size={16} />
              选择回放文件夹
            </button>
            <button onClick={() => fileInput.current?.click()}>
              <FileJson size={16} />
              单个 JSON 文件
            </button>
          </div>
        </Dialog>
      )}
      {player ? (
        <PhoneViewport player={player}>
          <Suspense fallback={playerLoading()}>
            <Experience {...player} />
          </Suspense>
        </PhoneViewport>
      ) : (
        !embedded && (
          <Gallery
            item={item}
            atWork={atWork}
            select={select}
            play={(next = item) => {
              if (next !== item) select(next)
              void open(next, 'play')
            }}
            resume={(resumeAt) => void open(item, { resumeAt })}
            watch={() => void open(item, 'film')}
            open={pick}
          />
        )
      )}
      {loading && (
        <Dialog title="正在载入回放" className="loading" onClose={cancel}>
          <div role="status">
            <i className="spinner" />
            正在校验文件与素材…
          </div>
        </Dialog>
      )}
      {error && (
        <Dialog title="无法打开回放" onClose={home}>
          <p className="setting-error" role="alert">
            <CircleAlert size={18} />
            {error instanceof PlayerLoadError ? error.message : error}
          </p>
          <button
            className="primary"
            onClick={() => {
              if (shareOnly || error instanceof PlayerLoadError) return location.reload()
              home()
              pick()
            }}
          >
            {shareOnly || error instanceof PlayerLoadError ? '刷新页面' : '重新导入'}
          </button>
        </Dialog>
      )}
      {embedded && !loaded && !loading && !error && (
        <div className="loading-screen">
          <button className="primary" onClick={() => void open(requested ?? initialCase, 'ready')}>
            重新载入
          </button>
        </div>
      )}
    </div>
  )
}
