import { ipviseProject } from '@core/ipviseRoute'
import type { Entry } from '@core/types'
import { IpviseExport } from './IpviseExport'
import { useT } from '../preferences/i18n'
import { shareAddress, type CaptureProgress } from '@core/douyin'
import { existingCommentsPrompt } from '@core/skills'
import { locateCanvasFile, previewAgentFile, referenceEntry } from '../agent/actions'
import { engine } from '../App'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, Download, Globe2, Hand, LoaderCircle, MousePointer2, Plus, RotateCw, X } from 'lucide-react'
import { webAddress, type BrowserDownload, type BrowserState } from '@core/browser'
import { useAgent } from '../agent/store'
import { useUi } from '../ui/store'

export function BrowserTab({ covered, onRoot }: { covered: boolean; onRoot: (entry: Entry) => void }) {
  const tr = useT()
  const [task, progress] = useState<CaptureProgress>()
  const bridge = window.desktop.browser
  const visible = useUi((s) => s.browser === 'visible') && !covered
  const view = useAgent((s) => s.view)
  const modal = useModalOpen()
  const area = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const current = useRef<number | null>(null)
  const [state, setState] = useState<BrowserState>()
  const project = ipviseProject(state?.url ?? '')
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  const tab = state?.active ?? null
  useEffect(() => {
    const unsubscribe = bridge.onState((next) => {
      setState(next)
      const moved = next.active !== current.current
      current.current = next.active
      if (moved || (next.url && (!input.current?.value || document.activeElement !== input.current)))
        setAddress(next.url)
    })
    const off = bridge.onProgress((next) => {
      progress(next)
      if (next.result) void engine?.refreshLoaded()
    })
    bridge.action({ type: 'ready' })
    return () => {
      off()
      unsubscribe()
      bridge.action({ type: 'close' })
    }
  }, [bridge])
  useLayoutEffect(() => {
    const box = area.current
    // The page is a native view drawn above every element, so it steps aside for modal dialogs.
    if (!visible || modal || view === 'conversation' || !box || !address) return
    const sync = () => {
      const { x, y, width, height } = box.getBoundingClientRect()
      bridge.action({ type: 'show', x, y, width, height })
    }
    const observer = new ResizeObserver(sync)
    observer.observe(box)
    sync()
    return () => {
      observer.disconnect()
      bridge.action({ type: 'hide' })
    }
  }, [visible, modal, view, bridge, !!address])
  return (
    <div className="wb-browser" hidden={!visible}>
      {!!state && (state.tabs.length > 1 || state.tabs.some(t => t.url)) && <div className="browser-tabs" role="tablist" aria-label={tr('网页标签')}>
        {state.tabs.map(t => <div key={t.id} className="browser-tab" data-active={t.id === tab || undefined}>
          <button type="button" role="tab" aria-selected={t.id === tab} title={t.title || t.url} onClick={() => bridge.action({ type: 'selectTab', tab: t.id })}
            onAuxClick={(e) => { if (e.button === 1) bridge.action({ type: 'closeTab', tab: t.id }) }}>
            {t.loading ? <LoaderCircle className="spin" /> : t.agent ? <MousePointer2 /> : <Globe2 />}
            <span>{t.title || t.url || tr('新标签页')}</span>
          </button>
          <button type="button" aria-label={tr('关闭标签页') + ' ' + t.title} onClick={() => bridge.action({ type: 'closeTab', tab: t.id })}><X /></button>
        </div>)}
        <button type="button" className="browser-tab-add" title={tr('新标签页')} aria-label={tr('新标签页')} onClick={() => bridge.action({ type: 'newTab' })}><Plus /></button>
      </div>}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const value = input.current!.value.trim()
          if (!value) return
          const url =
            shareAddress(value) ?? webAddress(/^[a-z][\w+.-]*:/i.test(value) ? value : 'https://' + value)
          if (!url) {
            setError(tr('请输入 HTTP 或 HTTPS 地址'))
            return
          }
          setError('')
          setAddress(url)
          input.current?.blur()
          bridge.action({ type: 'navigate', url })
        }}
      >
        <button
          type="button"
          disabled={!state?.back}
          onClick={() => bridge.action({ type: 'back' })}
          title={tr('网页后退')}
        >
          <ArrowLeft />
        </button>
        <button
          type="button"
          disabled={!state?.forward}
          onClick={() => bridge.action({ type: 'forward' })}
          title={tr('网页前进')}
        >
          <ArrowRight />
        </button>
        <button
          type="button"
          disabled={!address}
          onClick={() => bridge.action({ type: 'reload' })}
          title={tr('刷新网页')}
        >
          <RotateCw />
        </button>
        <input
          ref={input}
          key={tab + ' ' + address}
          autoFocus={!address}
          defaultValue={address}
          placeholder={tr('输入网址或粘贴抖音分享文本')}
          aria-label={tr('网址')}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="submit" title={tr('前往')}>
          <ArrowUpRight />
        </button>
      </form>
      {(error || state?.error) && <small role="alert">{error || tr('加载失败 ·') + ' ' + state?.error}</small>}
      {state?.control && <div className="browser-control" role="status" data-taken={state.control === 'user' || undefined}>
        {state.control === 'agent' ? <MousePointer2 /> : <Hand />}
        <span>{state.control === 'agent' ? tr('唐伯虎正在使用浏览器') : tr('已由你接管，唐伯虎暂停操作')}</span>
        <button type="button" onClick={() => bridge.action({ type: state.control === 'agent' ? 'takeOver' : 'handBack' })}>
          {state.control === 'agent' ? tr('我来操作') : tr('交还唐伯虎')}</button>
      </div>}
      {!!state?.downloads.length && <div className="browser-downloads">
        {state.downloads.toReversed().map(d => <div key={d.id} data-state={d.state}>
          {d.state === 'running' ? <LoaderCircle className="spin" /> : <Download />}
          <span title={d.name}>{d.name}</span>
          <small>{d.state === 'failed' ? d.error : d.state === 'completed' ? tr('已存入项目') : progressText(d)}</small>
          {d.file && <>
            <button type="button" onClick={() => void previewAgentFile(d.file!.path)}>{tr('打开')}</button>
            <button type="button" onClick={() => void locateCanvasFile(d.file!.path)}>{tr('画布定位')}</button>
          </>}
          <button type="button" aria-label={d.state === 'running' ? tr('取消下载') : tr('关闭')} onClick={() => bridge.action({ type: d.state === 'running' ? 'cancelDownload' : 'dismissDownload', id: d.id })}><X /></button>
        </div>)}
      </div>}
      {project && <IpviseExport key={project} project={project} onRoot={onRoot} />}
      {task && !project && (
        <div role="status" className="capture-status" data-error={!!task.error}>
          <span>{task.message}</span>
          {task.busy ? (
            <button onClick={() => bridge.action({ type: 'stop' })}>{tr('取消')}</button>
          ) : (
            <>
              {task.result && (
                <>
                  <button onClick={() => useUi.getState().open([task.result!.file], 0)}>{tr('打开文件')}</button>
                  <button onClick={() => void locateCanvasFile(task.result!.file.path)}>{tr('画布定位')}</button>
                  {task.kind === 'comments' || task.kind === 'research' ? (
                    <button
                      title={tr('引用评论表并填入策划草稿，确认后再发送')}
                      onClick={() => referenceEntry(task.result!.file, existingCommentsPrompt)}
                    >
                      {tr('策划选题')}</button>
                  ) : (
                    <button onClick={() => referenceEntry(task.result!.file)}>{tr('交给 Agent')}</button>
                  )}
                </>
              )}
              {task.error && (
                <button
                  onClick={() =>
                    void bridge
                      .run({
                        kind: task.kind,
                        url: task.url ?? state?.url,
                        limit: task.limit,
                        workLimit: task.workLimit,
                      })
                      .catch(() => {})
                  }
                >
                  {tr('重试')}</button>
              )}
              <button aria-label={tr('关闭任务提示')} onClick={() => progress(undefined)}>
                {tr('关闭')}</button>
            </>
          )}
        </div>
      )}
      <div className="browser-viewport" ref={area}>
        {!address && (
          <div className="wb-placeholder">
            <Globe2 />
            <p>{tr('输入网址，在工作区浏览网页')}</p>
          </div>
        )}
      </div>
    </div>
  )
}

function progressText({ received, total }: BrowserDownload) {
  const size = (received / 1048576).toFixed(1) + ' MB'
  return total > 0 ? Math.min(99, Math.floor(received / total * 100)) + '% · ' + size : size
}

/** True while any modal dialog (image viewer, settings, pickers, confirmations) is open. */
function useModalOpen() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const check = () => setOpen(!!document.querySelector('dialog:modal'))
    const observer = new MutationObserver(check)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
    check()
    return () => observer.disconnect()
  }, [])
  return open
}
