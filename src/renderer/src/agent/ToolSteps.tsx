import { useT } from '../preferences/i18n'
import { useState } from 'react'
import { Search, Check, ChevronRight, CircleAlert, LoaderCircle } from 'lucide-react'
import { sequenceLookupMiss } from '@core/media'
import type { AgentMessage } from '@core/agent'
import { ImageGallery } from './ImageGallery'

function title(step: AgentMessage) {
  if (sequenceLookupMiss(step)) return '未找到已有分镜计划'
  if (step.title === 'media_capabilities') return '检查生成能力'
  return step.title || '工具调用'
}

function Indicator({ running, failed }: { running: boolean; failed: boolean }) {
  if (running) return <LoaderCircle aria-hidden className="step-spin" />
  return failed ? <CircleAlert aria-hidden className="step-error" /> : <Check aria-hidden className="step-done" />
}

function Step({ step }: { step: AgentMessage }) {
  const tr = useT()
  const [open, toggle] = useState(false)
  const miss = sequenceLookupMiss(step)
  const running = step.state === 'running', failed = step.state === 'failed' && !miss
  return <div className="tool-detail">
    <button aria-expanded={open} onClick={() => toggle(!open)}>
      {miss ? <Search aria-hidden /> : <Indicator running={running} failed={failed} />}
      <span>{tr(title(step))}</span>
      {failed && <small className="step-error">{tr('未完成')}</small>}
      {running && <small>{tr('进行中')}</small>}
      <ChevronRight aria-hidden />
    </button>
    {open && <pre>{step.text || '暂无输出'}</pre>}
  </div>
}

export function ToolSteps({ tools, image }: { tools: AgentMessage[]; image?: (name: string) => string }) {
  const tr = useT()
  const [open, toggle] = useState(false)
  const failed = tools.filter(t => t.state === 'failed' && !sequenceLookupMiss(t)).length
  const running = tools.filter(t => t.state === 'running')
  const names = [...new Set((running.length ? running : tools).map(step => tr(title(step))))]
  // Repeated captures of an unchanged screen share one hash. Show the picture once.
  const images = new Map(tools.flatMap(step => (image && step.images || []).map(name => [name,
    { src: image!(name), label: tr(title(step)) }] as const)))
  const activity = running.length > 1 ? running.length + ' ' + tr('项进行中') : tr('进行中')
  return <div className="tool-steps" data-running={running.length > 0}>
    {tools.length === 1 ? <Step step={tools[0]} /> : <>
      <button aria-expanded={open} onClick={() => toggle(!open)}>
        <Indicator running={!!running.length} failed={!!failed} />
        <span>{names.length <= 2 ? names.join('、') : tr('执行记录')}</span>
        <small>{running.length > 0 && activity + ' · '}{tools.length} {tr('步')}</small>
        {!!failed && <small className="step-error">{failed} {tr('步未完成')}</small>}
        <ChevronRight aria-hidden />
      </button>
      {open && <div className="tool-children">{tools.map(step => <Step key={step.id} step={step} />)}</div>}
    </>}
    <ImageGallery images={[...images.values()]} />
  </div>
}
