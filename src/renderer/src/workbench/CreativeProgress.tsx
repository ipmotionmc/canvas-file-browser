import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, CircleAlert, LoaderCircle, Square } from 'lucide-react'
import type { CreativeRun } from '@core/creative'

function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60
    ? seconds + ' 秒'
    : Math.floor(seconds / 60) + ' 分 ' + String(seconds % 60).padStart(2, '0') + ' 秒'
}

function Elapsed({ start }: { start: number }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <time aria-hidden="true">{duration(now - start)}</time>
}

const labels = { plan: '构思方案', storyboard: '写入分镜表', image: '生成图片', video: '生成视频' }

function stepDuration(ms: number) {
  if (ms < 1000) return '不到 1 秒'
  return ms < 10000 ? (ms / 1000).toFixed(1) + ' 秒' : duration(ms)
}

const steps = [
  ['storyboard', '分镜表'],
  ['image', '关键帧'],
  ['video', '短片'],
] as const

function Sequence({ run }: { run: CreativeRun }) {
  // A step is complete only after its file has been delivered.
  const done = new Set(run.outputs.map((file) => file.kind))
  const current = steps.find(([kind]) => !done.has(kind))?.[0]
  return (
    <ol className="creative-steps" aria-label="短片进度">
      {steps.map(([kind, label], i) => (
        <li key={kind} data-done={done.has(kind)} aria-current={current === kind ? 'step' : undefined}>
          <span>{done.has(kind) ? <Check aria-label="已保存" /> : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  )
}

export function CreativeProgress({ run, at }: { run: CreativeRun; at: number }) {
  const [open, toggle] = useState(false)
  const history = useRef<HTMLOListElement>(null)
  const id = useId()
  const running = run.status === 'running'
  const Mark = running
    ? LoaderCircle
    : run.status === 'failed'
      ? CircleAlert
      : run.status === 'stopped'
        ? Square
        : Check
  const stages = run.steps ?? []
  useEffect(() => {
    if (open) history.current?.scrollIntoView({ block: 'nearest' })
  }, [open])
  const line = (
    <>
      <Mark className={running ? 'phase-spin' : undefined} />
      <span role="status">{run.stage}</span>
      {running ? <Elapsed start={at} /> : <time>{stepDuration(run.updatedAt - at)}</time>}
    </>
  )
  return (
    <div className="creative-progress">
      {running && run.action === 'sequence' && <Sequence run={run} />}
      {stages.length ? (
        <button
          className="creative-phase"
          aria-label={run.stage + (open ? '，收起执行记录' : '，查看执行记录')}
          aria-expanded={open}
          aria-controls={id}
          title={open ? '收起执行记录' : '查看执行记录'}
          onClick={() => toggle(!open)}
        >
          {line}
          <ChevronDown className="phase-toggle" />
        </button>
      ) : (
        <div className="creative-phase">{line}</div>
      )}
      {open && (
        <ol id={id} className="creative-history" ref={history} aria-label="执行记录">
          {stages.map(({ kind, startedAt }, i) => {
            const current = running && i === stages.length - 1
            const end = stages[i + 1]?.startedAt ?? run.updatedAt
            return (
              <li key={kind} aria-current={current ? 'step' : undefined}>
                <span>{kind === 'image' && run.action === 'sequence' ? '生成关键帧' : labels[kind]}</span>
                {current ? <Elapsed start={startedAt} /> : <time>{stepDuration(end - startedAt)}</time>}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
