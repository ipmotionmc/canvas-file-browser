import { createRoot } from 'react-dom/client'
import '../../../brand/favicon'
import { useEffect, useState } from 'react'
import { ChevronRight, History, MessagesSquare, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import type { ProjectHistory } from '@core/replay/history'
import type { ReplayBundle } from '@core/operations'
import { Experience } from '../../../../website/src/player/ReplayExperience'
import { formatTime } from '../../../../website/src/player/format'
import '../../../../website/src/style.css'
import './history.css'

const api = window.projectHistory
const date = new Intl.DateTimeFormat('zh-CN', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

function HistoryScreen() {
  const [info, setInfo] = useState<ProjectHistory>()
  const [item, setItem] = useState<ReplayBundle>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = async (work: () => Promise<ProjectHistory | ReplayBundle>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await work()
      if ('operations' in result) setItem(result)
      else setInfo(result)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void request(api.list)
  }, [])
  return (
    <div className="site">
      {item ? (
        <Experience
          initialBundle={item}
          start="play"
          local
          media={{
            url: (r) => 'cfb://history/' + item.id + '/' + r.sha256,
            save: (bundle) =>
              api.exportFolder(bundle.id, bundle.operations.length, bundle.presentation.segments),
          }}
          onExit={() => {
            setItem(undefined)
            void request(api.list)
          }}
        />
      ) : (
        <main className="history-library">
          <header>
            <span>
              <History size={19} /> 创作历史
            </span>
            <button disabled={busy} onClick={() => void request(api.list)} title="刷新历史">
              <RefreshCw size={16} />
            </button>
          </header>
          {info && (
            <>
              <h1>{info.project}</h1>
              <section>
                <div>
                  <strong>自动保存到本机</strong>
                  <p>
                    只在录制创作时保存：起始目录、源码、素材、对话、工具输出和生成提示词，包括未被 Agent 修改的文件。
                    不录制时不保存。每个项目最多保留 40 段，合计 8 GiB。大素材按需读取，单文件最多 2 GiB，每段最多 4
                    GiB。导出前请检查隐私内容。
                  </p>
                </div>
                <button
                  aria-label="自动保存到本机"
                  role="switch"
                  aria-checked={info.enabled}
                  disabled={busy}
                  onClick={() => void request(() => api.configure(!info.enabled))}
                >
                  <i />
                </button>
              </section>
              <div className="history-meta">
                <span>
                  {info.items.length} 段 ·{' '}
                  {info.bytes >= 1024 ** 3
                    ? (info.bytes / 1024 ** 3).toFixed(2) + ' GiB'
                    : (info.bytes / 1048576).toFixed(1) + ' MiB'}
                </span>
                <button disabled={busy || !info.items.length} onClick={() => void request(api.clear)}>
                  <Trash2 size={14} />
                  清除历史
                </button>
              </div>
              {info.warning && <p role="alert">部分操作未记录。{info.warning}</p>}
              {info.items.length === 0 && (
                <div className="history-empty">
                  <MessagesSquare size={26} />
                  <b>{info.enabled ? '开始一次创作' : '已暂停自动保存'}</b>
                  <p>
                    {info.enabled
                      ? '开始录制创作后，Agent 任务、表格修改和生成的素材会保存在这里。'
                      : '开启后会保存之后的创作过程。'}
                  </p>
                </div>
              )}
              {info.items.map((t) => (
                <button
                  key={t.id}
                  disabled={busy}
                  className="history-row"
                  onClick={() => void request(() => api.read(t.id))}
                >
                  <span className="history-icon">
                    {t.generations ? <Sparkles size={18} /> : <MessagesSquare size={18} />}
                  </span>
                  <span>
                    <strong>{t.title}</strong>
                    <small>
                      {date.format(t.started)}　{t.messages} 条消息　
                      {t.generations ? t.generations + ' 个生成任务　' : ''}
                      {t.operations} 个事件 {t.incomplete ? ' · 部分内容未保存' : ''}
                    </small>
                  </span>
                  <time>{formatTime(t.duration)}</time>
                  <ChevronRight size={16} />
                </button>
              ))}
            </>
          )}
          {busy && (
            <div className="history-busy" role="status">
              读取本地记录…
            </div>
          )}
          {error && <p role="alert">{error}</p>}
        </main>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<HistoryScreen />)
