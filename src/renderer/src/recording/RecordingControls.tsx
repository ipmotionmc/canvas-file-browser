import { useT } from '../preferences/i18n'
import { showPopup } from '../ui/CanvasMenu'
import { History, Square, Save, FileOutput } from 'lucide-react'
import { useStore } from 'zustand'
import type { MenuItem } from '@core/types'
import type { RecordingController } from './controller'

/** The recording menu's entries, for the toolbar button or another menu that holds them. */
export function recordingMenu(controller: RecordingController, tr: (text: string) => string) {
  const { status } = controller.store.getState()
  const items: MenuItem[] = [
    { id: 'history', label: tr('项目创作历史') },
    { id: 'toggle', label: tr('录制创作') },
    { id: 'resume', label: tr('继续已有录制') },
    ...(status.path ? [{ id: 'export', label: tr('导出回放') }] : []),
  ]
  const run = async (command: string | null) => {
    if (command === 'history') await window.desktop.history.open()
    if (command === 'toggle' || command === 'resume' || command === 'export') void controller.run(command)
  }
  return { items, run, busy: controller.store.getState().busy }
}

export function RecordingControls({
  controller,
  compact,
  inMenu,
}: {
  controller: RecordingController
  compact?: boolean
  /** Its menu lives in another menu, so the idle button is left out. */
  inMenu?: boolean
}) {
  const tr = useT()
  const { status, busy } = useStore(controller.store)
  const count = status.messages ?? 0
  const summary = count ? tr('对话消息') + ' ' + count : tr('等待对话')
  const unsaved = !!status.error && !status.path

  const choose = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const { left, bottom } = event.currentTarget.getBoundingClientRect()
    const menu = recordingMenu(controller, tr)
    await menu.run(await showPopup(menu.items, Math.round(left), Math.round(bottom + 5)))
  }
  return (
    <div className="recording-controls">
      {status.active || unsaved ? (
        <button
          type="button"
          disabled={busy}
          className="is-recording"
          onClick={() => void controller.run('toggle')}
          aria-label={status.active ? tr('结束录制') : tr('保存已录内容')}
          title={
            status.active
              ? [tr('结束录制'), summary, tr('已记录事件') + ' ' + status.operations].join(' · ')
              : tr('保存已录内容')
          }
        >
          {status.active ? <Square fill="currentColor" /> : <Save />}
          {!compact && status.active && <span>{count ? tr('消息') + ' ' + count : summary}</span>}
          {compact && (status.active ? tr('结束录制') : tr('保存已录内容'))}
        </button>
      ) : compact && status.path ? (
        <button type="button" disabled={busy} onClick={() => void controller.run('export')}>
          <FileOutput />
          {tr('导出回放')}
        </button>
      ) : inMenu ? null : (
        <button
          type="button"
          disabled={busy}
          aria-haspopup="menu"
          aria-label={tr('创作录制与回放')}
          title={tr('项目创作历史')}
          onClick={choose}
        >
          <History />
        </button>
      )}
      {!compact && status.error && (
        <span role="alert" title={status.error}>
          {tr('录制异常')}
        </span>
      )}
      {!compact && !!status.warnings.length && (
        <span title={status.warnings.join('\n')}>
          {status.warnings.length} {' ' + tr('项未打包')}
        </span>
      )}
    </div>
  )
}
