import { useT } from '../preferences/i18n'
import { useEffect, useRef, useState } from 'react'
import { AudioLines,
  Check,
  Clapperboard,
  CircleAlert,
  ImageIcon,
  ListChecks,
  LoaderCircle,
  RefreshCw,
  Sprout,
  X,
} from 'lucide-react'
import { jobActive, taskLimit, type ProjectJob } from '@core/media'
import { useUi } from '../ui/store'
import { directorySource, host, seedHost } from '../sources/runtime'
import { toast } from '../ui/ops'
import { locateCanvasFile } from '../agent/actions'

function useProjectJobs(root: string, open: boolean) {
  const [jobs, setJobs] = useState<ProjectJob[]>()
  const [failed, fail] = useState(false)
  const [version, refresh] = useState(0)
  useEffect(() => {
    setJobs(undefined)
  }, [root])
  useEffect(() => {
    if (!root) return
    let live = true,
      pending = false,
      again = false
    let timer: ReturnType<typeof setTimeout>
    function schedule(ms: number) {
      clearTimeout(timer)
      timer = setTimeout(read, ms)
    }
    async function read() {
      if (!live || document.hidden) return
      if (pending) {
        again = true
        return
      }
      pending = true
      try {
        const items = await seedHost.jobs(root)
        if (!live) return
        setJobs(items)
        fail(false)
        if (items.some(jobActive)) schedule(2400)
      } catch {
        if (live) {
          fail(true)
          schedule(6000)
        }
      } finally {
        pending = false
        if (live && again) {
          again = false
          schedule(150)
        }
      }
    }
    void read()
    const off = directorySource.onDirectoryChange(() => schedule(180))
    document.addEventListener('visibilitychange', read)
    return () => {
      live = false
      clearTimeout(timer)
      off()
      document.removeEventListener('visibilitychange', read)
    }
  }, [root, open, version])
  return { jobs, failed, refresh: () => refresh((n) => n + 1) }
}

const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const day = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
function TaskRow({ job, close, refresh }: { job: ProjectJob; close: () => void; refresh: () => void }) {
  const tr = useT()
  const [resuming, setResuming] = useState(false)
  const active = jobActive(job),
    done = job.state === 'succeeded'
  const Icon = { image: ImageIcon, video: Clapperboard, audio: AudioLines }[job.kind]
  const Mark = active ? LoaderCircle : done ? Check : CircleAlert
  const date = new Date(job.createdAt)
  async function reveal(path?: string) {
    if (!path) return
    try {
      const entry = (await host.resolve(path)).entry
      if (!entry) throw Error()
      close()
      await locateCanvasFile(entry.path)
    } catch {
      refresh()
      toast(tr('文件已移动或删除，请在项目中查看'), { kind: 'bad' })
    }
  }
  async function resume() {
    setResuming(true)
    try {
      await seedHost.resume(job.id)
      refresh()
    } catch {
      toast(tr('暂时无法恢复查询，请检查原种子'), { kind: 'bad' })
    } finally {
      setResuming(false)
    }
  }
  return (
    <li data-status={active ? 'active' : done ? 'done' : 'error'}>
      <button
        className="job-main"
        disabled={!job.outputPath && !job.seedPath}
        title={job.outputPath ? tr('在画布定位成品') : tr('在画布定位种子')}
        onClick={() => void reveal(job.outputPath ?? job.seedPath)}
      >
        <span className="job-kind">
          <Icon />
        </span>
        <span className="job-caption">
          <b>{job.name}</b>
          <small>
            <Mark />
            {done ? (job.outputPath ? tr('已完成') : tr('成品已移出项目')) : job.phase}
          </small>
        </span>
        <time>{(date.toDateString() === new Date().toDateString() ? time : day).format(date)}</time>
      </button>
      {(job.resume || (!!job.seedPath && done)) && (
        <div className="job-shortcuts">
          {job.resume && (
            <button disabled={resuming} onClick={() => void resume()}>
              <RefreshCw />
              {resuming ? tr('正在恢复') : tr('恢复查询')}
            </button>
          )}
          {job.seedPath && (
            <button title={tr('定位种子') + ' ' + job.name} onClick={() => void reveal(job.seedPath)}>
              <Sprout />
              {tr('定位种子')}</button>
          )}
        </div>
      )}
    </li>
  )
}
export function ProjectTasks() {
  const tr = useT()
  const root = useUi((s) => s.root?.path) ?? ''
  const [open, setOpen] = useState(false)
  const [filter, filterBy] = useState<'all' | 'running' | 'error'>('all')
  const ref = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const { jobs, failed, refresh } = useProjectJobs(root, open)
  const close = () => ref.current?.hidePopover()
  useEffect(() => {
    close()
    filterBy('all')
  }, [root])
  const active = jobs?.filter(jobActive).length ?? 0
  const issues = (j: ProjectJob) => j.state === 'interrupted' || j.state === 'failed'
  const issueCount = jobs?.filter(issues).length ?? 0
  const visible = jobs?.filter((j) => filter === 'all' || (filter === 'running' ? jobActive(j) : issues(j)))
  if (!root) return null
  return (
    <>
      <button
        ref={button}
        type="button"
        className="jobs-toggle"
        title={tr('生成任务')}
        aria-label={tr('生成任务')}
        aria-expanded={open}
        onClick={() => {
          const el = ref.current!,
            bounds = button.current!.getBoundingClientRect()
          el.style.right =
            Math.max(
              10,
              Math.min(innerWidth - Math.min(365, innerWidth - 20) - 10, innerWidth - bounds.right)
            ) + 'px'
          el.style.top = bounds.bottom + 8 + 'px'
          el.togglePopover()
        }}
      >
        <ListChecks />
        <span>{tr('生成任务')}</span>
        {active > 0 && <small>{active}</small>}
      </button>
      <div
        className="jobs-popover"
        ref={ref}
        popover="auto"
        role="region"
        aria-label={tr('项目生成任务')}
        onToggle={(e) => setOpen(e.currentTarget.matches(':popover-open'))}
      >
        <header>
          <strong>{tr('生成任务')}</strong>
          <span>{tr('当前项目')}</span>
          <button title={tr('刷新任务')} onClick={refresh}>
            <RefreshCw />
          </button>
          <button title={tr('关闭生成任务')} onClick={close}>
            <X />
          </button>
        </header>
        <nav>
          {(['all', 'running', 'error'] as const).map((id, i) => (
            <button key={id} aria-pressed={filter === id} onClick={() => filterBy(id)}>
              {[tr('全部'), tr('进行中'), tr('需处理')][i]}
              {id === 'running' && active > 0 ? ' ' + active : ''}
              {id === 'error' && issueCount > 0 ? ' ' + issueCount : ''}
            </button>
          ))}
        </nav>
        {failed ? (
          <button className="job-empty" onClick={refresh}>
            {tr('读取失败，点击重试')}</button>
        ) : !visible ? (
          <p className="job-empty">{tr('读取中…')}</p>
        ) : !visible.length ? (
          <p className="job-empty">
            <ListChecks />
            {filter === 'running'
              ? tr('当前没有进行中的任务')
              : filter === 'error'
                ? tr('没有需要处理的任务')
                : tr('生成图片或视频后，可在这里查看进度')}
          </p>
        ) : (
          <ul>
            {visible.map((job) => (
              <TaskRow key={job.id} job={job} close={close} refresh={refresh} />
            ))}
          </ul>
        )}
        {jobs?.length === taskLimit && <small>{tr('显示最近') + ' '}{taskLimit} {' ' + tr('项，进行中的任务优先')}</small>}
      </div>
    </>
  )
}
