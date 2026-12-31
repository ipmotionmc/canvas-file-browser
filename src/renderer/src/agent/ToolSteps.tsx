import { useT } from '../preferences/i18n'
import { useEffect, useState } from 'react'
import { Search, ChevronRight, CircleAlert, LoaderCircle, Check, FileText, FolderOpen, Terminal, Pencil, Image, Globe, Film, Wrench } from 'lucide-react'
import { sequenceLookupMiss } from '@core/media'
import type { AgentMessage, ToolStep } from '@core/agent'
import { stepCounts, stepRows, shortPath, baseName, type StepRow } from '@core/toolStep'
import { ImageGallery } from './ImageGallery'
import { tokenText } from '@core/usage'
import { usePreferences } from '../preferences/store'

type Tr = (text: string) => string
const count = (tr: Tr, template: string, n: number) => tr(template).replace('{n}', String(n))

function title(step: AgentMessage) {
  if (sequenceLookupMiss(step)) return '未找到已有分镜计划'
  const name = step.title?.replace(/^mcp__canvas_media__/, '')
  if (name === 'media_capabilities') return '检查生成能力'
  if (name === 'media_transcribe') return '语音转文字'
  if (name === 'share_publish') return '发布作品'
  if (name === 'share_list') return '查看已发布的作品'
  if (name === 'share_delete') return '删除已发布的作品'
  return step.title || '工具调用'
}

const ICONS: Record<ToolStep['kind'], typeof FileText> = {
  read: FileText, list: FolderOpen, search: Search, command: Terminal, edit: Pencil, image: Image, web: Globe, fetch: Globe, video: Film,
}
/** How many of each kind, as "读取 5 个文件". */
const PHRASES: Record<ToolStep['kind'], string> = {
  read: '读取 {n} 个文件', list: '查看 {n} 个目录', search: '搜索 {n} 次', command: '运行 {n} 条命令', edit: '修改 {n} 个文件',
  image: '查看 {n} 张图', web: '搜索网页 {n} 次', fetch: '读取 {n} 个网页', video: '查看 {n} 个视频',
}
const VERBS: Record<ToolStep['kind'], string> = {
  read: '读取', list: '查看目录', search: '搜索', command: '运行', edit: '修改', image: '查看', web: '搜索网页', fetch: '读取网页', video: '查看视频',
}
const byFile = (kind: ToolStep['kind']) => kind === 'read' || kind === 'edit' || kind === 'image'

export function duration(ms: number, tr: Tr) {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s} ${tr('秒')}` : `${Math.floor(s / 60)} ${tr('分')} ${s % 60} ${tr('秒')}`
}

function useNow() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return now
}

/** Time since a moment, ticking each second. */
export function Elapsed({ since }: { since: number }) {
  const tr = useT()
  return <>{duration(useNow() - since, tr)}</>
}

const quoted = (text: string) => `“${text}”`
function targetText(step: ToolStep, cwd: string) {
  const targets = step.targets ?? []
  if (step.kind === 'command') return step.command?.split('\n')[0]
  if (step.kind === 'search') return [targets[0] && quoted(targets[0]), targets[1] && shortPath(targets[1], cwd)].filter(Boolean).join(' · ')
  if (step.kind === 'web') return targets.map(quoted).join('、')
  if (step.kind === 'fetch') return targets.map(url => url.replace(/^https?:\/\//, '')).join('、')
  return targets.map(path => step.kind === 'list' ? shortPath(path, cwd) : baseName(path)).join('、')
}

function label(row: StepRow, tr: Tr, cwd: string): { verb: string; target?: string } {
  const message = row.messages[0]
  const { step } = row
  if (!step || sequenceLookupMiss(message)) {
    // The browser's steps read "action · element". Only the action has a translation.
    const [verb, ...target] = title(message).split(' · ')
    return { verb: tr(verb), target: target.join(' · ') || undefined }
  }
  const files = step.targets?.length ?? 0
  if (!('merged' in row) && !(byFile(step.kind) && files > 1)) return { verb: tr(VERBS[step.kind]), target: targetText(step, cwd) }
  const n = byFile(step.kind) ? files : row.messages.length
  const shown = targetText({ ...step, targets: step.targets?.slice(0, 2) }, cwd)
  return { verb: count(tr, PHRASES[step.kind], n), target: shown && shown + (files > 2 ? ' ' + tr('等') : '') }
}

const failedRow = (row: StepRow) => row.messages.some(m => m.state === 'failed') && !sequenceLookupMiss(row.messages[0])

type Open = ((path: string) => void) | undefined

/** A file inside the working directory opens in the preview. */
function FileList({ paths, cwd, open }: { paths: string[]; cwd: string; open: Open }) {
  const root = cwd.replace(/[\\/]+$/, '')
  return <div className="step-files">{paths.map((path, i) => {
    const inside = !!root && (path.startsWith(root + '/') || path.startsWith(root + '\\'))
    return inside && open
      ? <button key={path + i} className="agent-file-link" title={path} onClick={() => open(path)}>{shortPath(path, cwd)}</button>
      : <span key={path + i}>{shortPath(path, cwd)}</span>
  })}</div>
}

function Detail({ row, cwd, open }: { row: StepRow; cwd: string; open: Open }) {
  const tr = useT()
  const message = row.messages.at(-1)!
  const { step } = row
  if (step && 'merged' in row) return step.kind === 'web' || step.kind === 'search' || step.kind === 'fetch'
    ? <div className="step-files">{(step.targets ?? []).map((t, i) => <span key={t + i}>{step.kind === 'fetch' ? t : quoted(t)}</span>)}</div>
    : <FileList paths={step.targets ?? []} cwd={cwd} open={open} />
  if (step?.kind === 'command' && step.command) {
    const output = step.outputAt !== undefined ? message.text.slice(step.outputAt).trim() : ''
    const took = message.endedAt && message.endedAt - message.at >= 1000 ? duration(message.endedAt - message.at, tr) : undefined
    const meta = [step.exitCode !== undefined && `${tr('退出码')} ${step.exitCode}`, took && `${tr('用时')} ${took}`, message.tokens && `${message.tokens.toLocaleString('en-US')} Token`].filter(Boolean).join(' · ')
    return <div className="step-command" data-failed={message.state === 'failed'}>
      <pre><span aria-hidden className="step-prompt">$ </span>{step.command}</pre>
      {output && <pre className="step-output">{output}</pre>}
      {(meta || (!output && message.state !== 'running')) && <footer>
        {!output && message.state !== 'running' && <span>{tr('没有输出')}</span>}
        {meta && <span className="step-meta">{meta}</span>}
      </footer>}
    </div>
  }
  return <pre>{message.text || tr('暂无输出')}</pre>
}

function StepLine({ row, cwd, openFile }: { row: StepRow; cwd: string; openFile: Open }) {
  const tr = useT()
  const [open, toggle] = useState(false)
  const message = row.messages.at(-1)!
  const running = message.state === 'running', failed = failedRow(row)
  const { verb, target } = label(row, tr, cwd), locale = usePreferences(s => s.locale)
  const cost = row.messages.reduce((n, m) => n + (m.tokens ?? 0), 0)
  const Icon = sequenceLookupMiss(message) ? Search : row.step ? ICONS[row.step.kind] : Wrench
  return <div className="tool-detail" data-state={running ? 'running' : failed ? 'failed' : undefined}>
    <button aria-expanded={open} onClick={() => toggle(!open)}>
      {running ? <LoaderCircle aria-hidden className="step-spin" /> : failed ? <CircleAlert aria-hidden className="step-error" /> : <Icon aria-hidden className="step-kind" />}
      <span className="step-verb">{verb}</span>
      {target && <span className="step-target" data-mono={row.step?.kind === 'command'} title={target}>{target}</span>}
      {running && <small className="step-time"><Elapsed since={message.at} /></small>}
      {failed && <small className="step-error">{row.step?.exitCode ? `${tr('退出码')} ${row.step.exitCode}` : tr('未完成')}</small>}
      {cost >= 1000 && <small className="step-cost" title={tr('结果在上下文里占用的 Token')}>{tokenText(cost, locale)}</small>}
      <ChevronRight aria-hidden className="step-chevron" />
    </button>
    {open && <Detail row={row} cwd={cwd} open={openFile} />}
  </div>
}

/** A running group shows its last few steps; older ones fold into one line. */
const RECENT = 4

function summary(tools: AgentMessage[], tr: Tr) {
  const parts = stepCounts(tools, step => title(step).split(' · ')[0]).map(([key, n]) => key in PHRASES
    ? count(tr, PHRASES[key as ToolStep['kind']], n)
    : tr(key) + (n > 1 ? ` ×${n}` : ''))
  return parts.slice(0, 3).join('、') + (parts.length > 3 ? ' ' + tr('等') : '')
}

export function ToolSteps({ tools, image, cwd = '', open: openFile }: { tools: AgentMessage[]; image?: (name: string) => string; cwd?: string; open?: (path: string) => void }) {
  const tr = useT()
  const [choice, toggle] = useState<boolean>()
  const [all, showAll] = useState(false)
  const rows = stepRows(tools)
  const running = tools.some(t => t.state === 'running')
  const failed = rows.filter(failedRow)
  // Repeated captures of an unchanged screen share one hash. Show the picture once.
  const images = new Map(tools.flatMap(step => (image && step.images || []).map(name => [name,
    { src: image!(name), label: tr(title(step)) }] as const)))
  // Several in one step were put there to be seen, so all of them are.
  const gallery = <ImageGallery images={[...images.values()]} most={Math.max(3, ...tools.map(step => step.images?.length ?? 0))} />
  if (rows.length === 1) return <div className="tool-steps" data-running={running}><StepLine row={rows[0]} cwd={cwd} openFile={openFile} />{gallery}</div>
  // Open while it runs, unless the user chose otherwise. A finished group folds to one line.
  const open = choice ?? running
  // Folding a single step saves no room, so fold only two or more.
  const hidden = open && running && !all && rows.length - RECENT > 1 ? rows.length - RECENT : 0
  const end = Math.max(...tools.map(t => t.endedAt ?? t.at))
  const took = !running && end - tools[0].at >= 1000 ? duration(end - tools[0].at, tr) : undefined
  return <div className="tool-steps" data-running={running}>
    <button className="step-group" aria-expanded={open} onClick={() => toggle(!open)}>
      {running ? <LoaderCircle aria-hidden className="step-spin" /> : failed.length ? <CircleAlert aria-hidden className="step-error" /> : <Check aria-hidden className="step-done" />}
      <span className="step-verb">{summary(tools, tr)}</span>
      {!!failed.length && <small className="step-error">{failed.length} {tr('步未完成')}</small>}
      <small className="step-time">{running ? `${tools.length} ${tr('步')}` : took}</small>
      <ChevronRight aria-hidden className="step-chevron" />
    </button>
    {open && <div className="tool-children">
      {hidden > 0 && <button className="step-more" onClick={() => showAll(true)}>{count(tr, '还有 {n} 步', hidden)}</button>}
      {rows.slice(hidden).map(row => <StepLine key={row.id} row={row} cwd={cwd} openFile={openFile} />)}
    </div>}
    {!open && failed.length > 0 && <div className="tool-failed">{failed.map(row => <StepLine key={row.id} row={row} cwd={cwd} openFile={openFile} />)}</div>}
    {gallery}
  </div>
}
