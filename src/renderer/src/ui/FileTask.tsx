import { useT } from '../preferences/i18n'
import { useEffect, useState } from 'react'
import { taskFinished, taskPercent, type FileTaskProgress } from '@core/fileTask'
import { useUi } from './store'
import { Icon } from './Icon'

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const unit = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / 1024 ** unit).toFixed(unit > 1 ? 1 : 0)} ${['B', 'KB', 'MB', 'GB'][unit]}`
}
const leaf = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1) || path

/** Shared subscription survives root navigation and recovers an operation after renderer reload. */
export function FileTask() {
  const task = useUi(s => s.fileTask)
  useEffect(() => {
    let alive = true, received = false
    const off = window.desktop.onFileTask(task => { received = true; useUi.getState().set({ fileTask: task }) })
    void window.desktop.currentFileTask().then(task => {
      if (alive && !received && task) {
        useUi.getState().set({ fileTask: task })
      }
    }).catch(() => {})
    return () => { alive = false; off() }
  }, [])
  return task ? <TaskCard key={task.id} task={task} /> : null
}

function TaskCard({ task }: { task: FileTaskProgress }) {
  const tr = useT()
  const [visible, setVisible] = useState(Date.now() - task.startedAt >= 300)
  const [collapsed, setCollapsed] = useState(false)
  const [now, setNow] = useState(Date.now())
  const finished = taskFinished(task), problem = task.phase === 'failed' || task.phase === 'partial'
  const percent = taskPercent(task)
  const clear = () => { if (useUi.getState().fileTask?.id === task.id) useUi.getState().set({ fileTask: null }) }

  useEffect(() => {
    const timer = setTimeout(() => {
      const current = useUi.getState().fileTask
      if (current?.id === task.id && !taskFinished(current)) setVisible(true)
    }, Math.max(0, 300 - (Date.now() - task.startedAt)))
    return () => clearTimeout(timer)
  }, [task.id, task.startedAt])
  useEffect(() => { if (problem) { setVisible(true); setCollapsed(false) } }, [problem])
  useEffect(() => {
    if (task.phase !== 'done') return
    const timer = setTimeout(() => {
      if (useUi.getState().fileTask?.id === task.id) useUi.getState().set({ fileTask: null })
    }, visible ? 4500 : 0)
    return () => clearTimeout(timer)
  }, [task.id, task.phase, visible])
  useEffect(() => {
    if (!visible || finished) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [visible, finished])

  if (!visible) return null
  const bin = window.desktop.platform === 'darwin' ? '废纸篓' : tr('回收站')
  const verb = task.kind === 'copy' ? tr('复制') : task.kind === 'move' ? '移动' : `移到${bin}`
  const title = task.phase === 'done' ? (task.kind === 'trash' ? `已移到${bin}` : `${verb}完成`)
    : task.phase === 'partial' ? `${task.completed} 项完成，${task.failed} 项未完成`
    : task.phase === 'failed' ? `${verb}未完成`
    : task.phase === 'preparing' ? '正在统计文件'
    : task.phase === 'finishing' ? (task.kind === 'trash' ? `正在移到${bin}` : '正在收尾') : `正在${verb}`
  const elapsed = Math.max(0, Math.floor(((finished ? task.updatedAt : now) - task.startedAt) / 1000))
  const time = elapsed < 60 ? `${elapsed} 秒` : `${Math.floor(elapsed / 60)} 分 ${elapsed % 60} 秒`
  const statusIcon = problem ? '!' : finished ? '✓' : null

  if (collapsed && !problem) return <button type="button" className="file-task-pill" onClick={() => setCollapsed(false)} aria-label="展开文件任务进度">
    <span className={'task-indicator' + (finished ? ' finished' : '')}>{statusIcon ?? <Icon name="copy" size={14} />}</span>
    <span>{title}</span><span className="task-pill-percent">{percent !== null ? `${percent}%` : '···'}</span>
  </button>

  return <aside className={'file-task-card' + (problem ? ' problem' : '') + (finished ? ' finished' : '')} aria-label="文件任务进度">
    <div className="task-heading">
      <span className="task-symbol">{statusIcon ?? <Icon name={task.kind === 'copy' ? 'copy' : 'folder'} size={19} />}</span>
      <div className="task-heading-text"><strong role="status" aria-live="polite">{title}</strong>
        <span title={task.destination}>{task.kind === 'trash' ? `系统${bin}` : `到「${leaf(task.destination)}」`}</span></div>
      <button type="button" className="icon-btn" title={finished ? '关闭任务结果' : '收起进度，任务继续'} aria-label={finished ? '关闭任务结果' : '收起进度，任务继续'} onClick={finished ? clear : () => setCollapsed(true)}>
        <Icon name={finished ? 'close' : 'minus'} size={15} />
      </button>
    </div>
    {!problem && <>
      <div className="task-progress-label"><span>{task.phase === 'preparing' ? `已发现 ${task.itemsTotal.toLocaleString()} 项` : `${task.itemsDone.toLocaleString()} / ${task.itemsTotal.toLocaleString()} 项`}</span>
        <strong>{percent !== null ? `${percent}%` : task.phase === 'preparing' ? tr('准备中') : '处理中'}</strong></div>
      <div className={'task-track' + (percent === null ? ' indeterminate' : '')} role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined} aria-valuetext={percent === null ? title : `${percent}%`}>
        <div className="task-fill" style={percent === null ? undefined : { width: `${percent}%` }} />
      </div>
    </>}
    <div className="task-current" title={task.currentName}>{problem ? <span className="task-error">{task.error || '部分文件无法处理，请检查权限或磁盘空间'}</span>
      : <><Icon name="file" size={12} /><span>{finished ? (task.kind === 'trash' ? `可从${bin}恢复` : '文件已就位') : task.currentName || '读取文件信息…'}</span></>}</div>
    <div className="task-footer"><span>{task.bytesTotal > 0 ? `${size(task.bytesDone)} / ${size(task.bytesTotal)}` : '本地文件任务'}</span><span>{finished ? '耗时' : '已用'} {time}</span></div>
  </aside>
}
