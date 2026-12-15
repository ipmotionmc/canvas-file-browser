import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { parseReplay, verifyResources, type ReplayBundle } from '@core/operations'
import { MAX_REPLAY_FILE_BYTES } from '@core/replay/limits'
import { CASES, type ReplayCase } from './cases'
import { embedded } from './config'
import { Gallery } from './Gallery'
import { Dialog } from './Dialog'

const loadPlayer = () => import('./player/ReplayExperience')
const Experience = lazy(async () => ({ default: (await loadPlayer()).Experience }))
const query = new URLSearchParams(location.search)
const requested = query.get('replay')
const initialCase = CASES.find((c) => c.id === query.get('case')) ?? CASES[0]
export type StartMode = 'play' | 'film' | 'ready'
type Source = ReplayCase | string | File
type Loaded = { bundle: ReplayBundle; source: Source; start: StartMode }

async function readBundle(source: Source, signal: AbortSignal) {
  let blob: Blob
  if (source instanceof File) blob = source
  else {
    const name = typeof source === 'string' ? source : source.file
    if (!/^[A-Za-z0-9._-]+\.canvas-replay\.json$/.test(name)) throw new Error('回放包文件名无效')
    const response = await fetch(import.meta.env.BASE_URL + name, { signal })
    if (!response.ok) throw new Error('未找到回放包，请检查链接或重新导入。')
    blob = await response.blob()
  }
  if (blob.size > MAX_REPLAY_FILE_BYTES) throw new Error('回放包不能超过 96 MB')
  const text = await blob.text()
  signal.throwIfAborted()
  const bundle = parseReplay(JSON.parse(text))
  await verifyResources(bundle.resources)
  return bundle
}

function updateCase(item: ReplayCase) {
  const url = new URL(location.href)
  url.searchParams.delete('replay')
  url.searchParams.set('case', item.id)
  history.replaceState(null, '', url)
}

export function App() {
  const [item, setItem] = useState(initialCase)
  const [loaded, setLoaded] = useState<Loaded>()
  const [loading, setLoading] = useState(embedded || !!requested)
  const [error, setError] = useState('')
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
  async function open(source: Source, start: StartMode) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setError('')
    setLoading(true)
    try {
      const [bundle] = await Promise.all([readBundle(source, controller.signal), loadPlayer()])
      if (controller.signal.aborted) return
      setLoaded({ bundle, source, start })
      window.scrollTo(0, 0)
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof SyntaxError
            ? '请选择有效的 .canvas-replay.json 回放包。'
            : e instanceof Error
              ? e.message
              : '无法打开回放包'
        )
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }
  useEffect(() => {
    if (embedded || requested) void open(requested ?? initialCase, 'ready')
    return () => request.current?.abort()
  }, [])
  useEffect(() => {
    document.title = loaded ? loaded.bundle.title + ' · 素材画布' : '创作回放 · 素材画布'
  }, [loaded])
  const home = () => {
    setLoaded(undefined)
    setError('')
    select(item)
  }
  const pick = () => fileInput.current?.click()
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
      {loaded ? (
        <Suspense
          fallback={
            <div className="loading-screen">
              <i className="spinner" />
            </div>
          }
        >
          <Experience
            initialBundle={loaded.bundle}
            start={loaded.start}
            onExit={home}
            item={
              typeof loaded.source === 'string' || loaded.source instanceof File ? undefined : loaded.source
            }
            filename={typeof loaded.source === 'string' ? loaded.source : undefined}
          />
        </Suspense>
      ) : (
        !embedded && (
          <Gallery
            item={item}
            select={select}
            play={() => void open(item, 'play')}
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
            {error}
          </p>
          <button
            className="primary"
            onClick={() => {
              home()
              pick()
            }}
          >
            重新导入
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
