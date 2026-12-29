import { useT } from '../preferences/i18n'
import { useEffect, useRef, useState } from 'react'
import { toast } from '../ui/ops'
import {
  CircleStop,
  CircleAlert,
  FileSpreadsheet,
  FileVideo,
  Globe2,
  Film,
  Play,
  LoaderCircle,
  Scan,
} from 'lucide-react'
import type { AgentMessage } from '@core/agent'
import { MediaJobRow } from './MediaJobCard'
import { VideoResult } from './MediaResult'
import type { JobFile, SequenceSelection } from './sequenceLinks'
import { locateShot, previewAgentFile, viewAgentFile } from './actions'
import './workspaceStep.css'

function StopSequence({ sessionId, id }: { sessionId: string; id: string }) {
  const tr = useT()
  const [stopping, setStopping] = useState(false)
  async function stop(id: string) {
    setStopping(true)
    try {
      await window.desktop.agent.stopSequence(sessionId, id)
    } catch (error) {
      toast(String(error), { kind: 'bad' })
    } finally {
      setStopping(false)
    }
  }
  return (
    <button
      className="sequence-stop"
      disabled={stopping}
      onClick={() => void stop(id)}
      title="停止排队和合成，已提交的生成任务仍会保存"
    >
      {stopping ? tr('正在停止') : tr('停止后续步骤')}
    </button>
  )
}

export function WorkspaceStep({
  message,
  sessionId,
  cwd,
  assets,
  active,
}: {
  message: AgentMessage
  sessionId: string
  cwd: string
  assets?: JobFile[]
  active?: SequenceSelection
}) {
  const tr = useT()
  const details = useRef<HTMLDetailsElement>(null)
  const step = useRef<HTMLElement>(null)
  const activeId = assets?.find((a) => a.index === active?.index && a.job.kind === active?.kind)?.job.jobId
  const filmActive = active?.kind === 'film'
  useEffect(() => {
    if (!activeId && !filmActive) return
    if (activeId && details.current) details.current.open = true
    const frame = requestAnimationFrame(() => {
      const row = step.current?.querySelector<HTMLElement>('[aria-current="true"]')
      row?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [activeId, filmActive])
  const cut = message.assemblyStep
  const file = cut?.file ?? message.browserStep?.file
  const failed = message.state === 'failed'
  const loading = message.state === 'running'
  const Mark = cut?.stopped
    ? CircleStop
    : loading
      ? LoaderCircle
      : failed
        ? CircleAlert
        : cut
          ? Film
          : !file
            ? Globe2
            : message.browserStep?.kind === 'download'
              ? FileVideo
              : FileSpreadsheet
  return (
    <section
      ref={step}
      className="browser-step"
      data-state={cut?.stopped ? 'stopped' : message.state}
      aria-label={message.title}
    >
      <Mark aria-hidden size={16} />
      <div>
        {cut?.sequenceId && loading && <StopSequence sessionId={sessionId} id={cut.sequenceId} />}
        <strong>{(([verb, ...rest]) => [tr(verb), ...rest].join(' · '))((message.title ?? '').split(' · '))}</strong>
        <span role="status">{message.text}</span>
        {cut && file && !loading && !failed && <VideoResult path={file.path} name={file.name} />}
        {file && (
          <div
            className="browser-output"
            aria-current={filmActive || undefined}
            data-film={cut ? true : undefined}
          >
            <button title={file.path} onClick={() => void previewAgentFile(file.path)}>
              {cut && <Play aria-hidden size={12} fill="currentColor" />}
              {cut ? tr('预览成片') : file.name}
            </button>
            {cut && <span title={file.path}>{file.name}</span>}
            <button
              aria-label={cut ? tr('在画布中定位成片') : tr('在画布中定位采集结果')}
              title={tr('在画布中定位')}
              onClick={() =>
                cut?.sequenceId ? void locateShot([file.path]) : void viewAgentFile({ ...file, kind: 'added' })
              }
            >
              <Scan size={14} />
            </button>
          </div>
        )}
        {!!assets?.length && (
          <details className="result-files" ref={details}>
            <summary>{tr('素材文件 ·') + ' '}{assets.length}</summary>
            <div className="result-list">
              {assets.map(({ job, label, paths }) => (
                <MediaJobRow
                  key={job.jobId}
                  cwd={cwd}
                  job={job}
                  label={label}
                  paths={paths}
                  active={activeId === job.jobId}
                />
              ))}
            </div>
          </details>
        )}
      </div>
    </section>
  )
}
