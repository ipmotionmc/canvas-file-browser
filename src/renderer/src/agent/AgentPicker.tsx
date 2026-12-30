import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, RotateCw, Terminal } from 'lucide-react'
import { AGENT_LABELS, agentBusy, findModel, type AgentInstallation, type AgentProvider, type AgentSession } from '@core/agent'
import { useT } from '../preferences/i18n'
import { Popover } from '../ui/Popover'
import { newEffort, newModel, useAgent } from './store'
import './agentPicker.css'

const Burst = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden>
  {Array.from({ length: 10 }, (_, i) => <path key={i} d={`M12 9.4V${i % 2 ? 4.6 : 3}`} transform={`rotate(${i * 36} 12 12)`} />)}
</svg>
const AgentIcon = ({ id }: { id: AgentProvider }) => id === 'claude' ? <Burst /> : <Terminal />

/** "codex-cli 0.180.0" and "2.1.3 (Claude Code)" both sit under the name of the agent already. */
const version = (install: AgentInstallation) => /\d+\.\d+\S*/.exec(install.version ?? '')?.[0] ?? install.version ?? ''

const EFFORT_LABELS: Record<string, string> = { none: '不思考', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高', ultra: '极限', persistent: '持续' }
/** Levels that do more than think harder say so. */
const EFFORT_HINTS: Record<string, string> = { ultra: '最高强度，自动拆分子任务', persistent: '长时间持续工作' }

/** One chip for what runs the conversation: the agent, its model and how hard it thinks. */
export function AgentPicker({ session, provider, detecting, detect }: {
  session?: AgentSession
  provider: AgentProvider
  detecting: boolean
  detect: () => void
}) {
  const tr = useT()
  const { loaded, sending, installations, setProvider, loadModels, setModel, setEffort } = useAgent()
  const models = useAgent(s => s.models[provider])
  const error = useAgent(s => s.modelErrors[provider])
  const pickedModel = useAgent(s => newModel(s, provider))
  const pickedEffort = useAgent(s => newEffort(s, provider))
  const button = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const cli = installations.find(i => i.provider === provider && i.available)
  useEffect(() => { if (cli) void loadModels(provider) }, [provider, cli?.executable, cli?.version])
  const rows = () => [...menu.current!.querySelectorAll<HTMLButtonElement>('button:enabled')]
  useEffect(() => { if (open) (menu.current!.querySelector<HTMLButtonElement>('[aria-checked=true]:enabled') ?? rows()[0])?.focus() }, [open])
  const close = () => { setOpen(false); button.current?.focus() }
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Tab') return setOpen(false)
    event.stopPropagation()
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1, Home: 0, End: 0 }[event.key]
    if (event.key === 'Escape') { event.preventDefault(); return close() }
    if (step === undefined) return
    event.preventDefault()
    const all = rows(), at = all.indexOf(document.activeElement as HTMLButtonElement)
    all[event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + step + all.length) % all.length]?.focus()
  }

  const locked = !!session, busy = !!session && agentBusy(session.status), fixed = sending || busy
  const current = session ? session.model ?? session.usedModel : pickedModel
  // A conversation from before the picker may resume on an older model. Say so only once the CLI reports it.
  const unknown = !current && !!session?.providerSessionId
  const row = current ? findModel(models, current) : unknown ? undefined : models?.find(m => m.isDefault)
  const modelName = row?.label ?? current ?? tr('默认模型')
  const effort = session ? session.effort : pickedEffort
  const effortName = (e: string) => tr(EFFORT_LABELS[e] ?? e)
  const efforts = row?.efforts ?? []
  const shownEffort = effort ? effortName(effort) : efforts.length && row?.defaultEffort ? effortName(row.defaultEffort) : undefined
  const install = installations.find(i => i.provider === provider)
  const title = [AGENT_LABELS[provider] + ' · ' + modelName + (shownEffort ? ' · ' + tr('思考强度') + ' ' + shownEffort : ''),
    install?.version ?? install?.error, busy ? tr('任务结束后可切换模型和思考强度') : ''].filter(Boolean).join('\n')

  return <>
    <button ref={button} type="button" className="agent-choice agent-run" aria-haspopup="menu" aria-expanded={open} disabled={!loaded}
      onClick={() => setOpen(!open)} aria-label={tr('模型与思考强度') + ' · ' + title.split('\n')[0]} title={title}>
      <AgentIcon id={provider} />
      {!loaded || (detecting && !open) ? <span>{tr('检测中…')}</span> : <>
        <span className="agent-run-model">{cli ? modelName : AGENT_LABELS[provider]}</span>
        {shownEffort && <span className="agent-run-effort">{shownEffort}</span>}
      </>}
      <ChevronDown />
    </button>
    {open && <Popover anchor={button} close={() => setOpen(false)} className="agent-menu agent-run-menu" label={tr('模型与思考强度')} role="menu">
      <div ref={menu} role="none" onKeyDown={key}>
        <p className="agent-menu-heading">Agent</p>
        <div className="agent-run-agents" role="group" aria-label="Agent">
          {(['codex', 'claude'] as const).map(id => {
            const it = installations.find(i => i.provider === id)
            return <button key={id} type="button" role="menuitemradio" aria-checked={id === provider} disabled={id !== provider && (locked || sending)}
              title={[it?.available ? version(it) : it?.executable ? tr('无法运行') : tr('未安装'), it?.executable, it?.accountLabel && tr(it.accountLabel)].filter(Boolean).join('\n')}
              onClick={() => { if (id !== provider) setProvider(id) }}>
              <AgentIcon id={id} /><span>{AGENT_LABELS[id]}</span>
              {!it?.available && <small data-missing>{it?.executable ? tr('无法运行') : tr('未安装')}</small>}
            </button>
          })}
        </div>
        {locked && <p>{tr('新建会话可切换 Agent')}</p>}

        {cli && <>
          <p className="agent-menu-heading">{tr('模型')}</p>
          {!models
            ? <button type="button" role="menuitem" className="agent-detect" disabled={!error} onClick={() => void loadModels(provider, true)}>
              <RotateCw className={error ? undefined : 'step-spin'} /><span>{error ? tr('模型列表读取失败，点击重试') : tr('正在读取模型列表…')}</span>
            </button>
            : <div className="agent-run-models">
              {current && !row && <button type="button" role="menuitemradio" aria-checked disabled={fixed}><span>{current}</span><Check /></button>}
              {models.map(m => <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === row?.id} disabled={fixed}
                title={m.resolved} onClick={() => { if (m.id !== row?.id) void setModel(m.id) }}>
                <span>{m.label}</span>{m.isDefault && <small>{tr('默认')}</small>}{m.id === row?.id && <Check />}
              </button>)}
            </div>}
        </>}

        {efforts.length > 0 && <>
          <p className="agent-menu-heading">{tr('思考强度')}</p>
          <div className="agent-run-efforts" role="group" aria-label={tr('思考强度')}>
            {/* Where nobody told which level the default is, it is a choice of its own. */}
            {!efforts.includes(row?.defaultEffort ?? '') && <button type="button" role="menuitemradio" disabled={fixed} aria-checked={!effort} onClick={() => void setEffort(null)}>{tr('默认')}</button>}
            {efforts.map(e => <button key={e} type="button" role="menuitemradio" disabled={fixed}
              aria-checked={(effort ?? row?.defaultEffort) === e}
              title={[EFFORT_HINTS[e] && tr(EFFORT_HINTS[e]), e === row?.defaultEffort && tr('默认')].filter(Boolean).join(' · ') || undefined}
              onClick={() => void setEffort(e === row?.defaultEffort ? null : e)}>{effortName(e)}</button>)}
          </div>
        </>}
        {busy && <p>{tr('任务结束后可切换模型和思考强度')}</p>}

        <hr />
        <button type="button" role="menuitem" className="agent-detect" disabled={busy} aria-disabled={detecting} onClick={() => { if (!detecting) detect() }}>
          <RotateCw className={detecting ? 'step-spin' : undefined} />
          <span role="status">{detecting ? tr('检测中…') : provider === 'codex' ? tr('检测版本与登录账号') : tr('重新检测版本')}</span>
        </button>
      </div>
    </Popover>}
  </>
}
