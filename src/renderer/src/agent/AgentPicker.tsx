import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, RotateCw, Terminal } from 'lucide-react'
import { AGENT_LABELS, type AgentInstallation, type AgentProvider } from '@core/agent'
import { useT } from '../preferences/i18n'
import { Popover } from '../ui/Popover'
import { useAgent } from './store'
import './agentPicker.css'

const Burst = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden>
  {Array.from({ length: 10 }, (_, i) => <path key={i} d={`M12 9.4V${i % 2 ? 4.6 : 3}`} transform={`rotate(${i * 36} 12 12)`} />)}
</svg>

/** "codex-cli 0.180.0" and "2.1.3 (Claude Code)" both sit under the name of the agent already. */
const version = (install: AgentInstallation) => /\d+\.\d+\S*/.exec(install.version ?? '')?.[0] ?? install.version ?? ''

/** Which agent a new conversation starts with, and what is installed of each. */
export function AgentPicker({ provider, locked, busy, detecting, detect }: {
  provider: AgentProvider
  /** A conversation stays with the agent it began with. */
  locked: boolean
  busy: boolean
  detecting: boolean
  detect: () => void
}) {
  const tr = useT()
  const { loaded, sending, installations, setProvider } = useAgent()
  const button = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const rows = () => [...menu.current!.querySelectorAll<HTMLButtonElement>('button:enabled')]
  useEffect(() => { if (open) (menu.current!.querySelector<HTMLButtonElement>('[aria-checked=true]:enabled') ?? rows()[0])?.focus() }, [open])
  const close = () => { setOpen(false); button.current?.focus() }
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Tab') return setOpen(false)
    event.stopPropagation()
    const step = { ArrowDown: 1, ArrowUp: -1, Home: 0, End: 0 }[event.key]
    if (event.key === 'Escape') { event.preventDefault(); return close() }
    if (step === undefined) return
    event.preventDefault()
    const all = rows(), at = all.indexOf(document.activeElement as HTMLButtonElement)
    all[event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + step + all.length) % all.length]?.focus()
  }
  const current = installations.find(i => i.provider === provider)
  return <>
    <button ref={button} type="button" className="agent-choice" aria-haspopup="menu" aria-expanded={open} disabled={!loaded}
      onClick={() => setOpen(!open)} aria-label={AGENT_LABELS[provider] + ' · ' + tr('选择 Agent')}
      title={[current?.version ?? current?.error, current?.executable, locked ? tr('新建会话可切换 Agent') : tr('选择 Agent')].filter(Boolean).join('\n')}>
      {!loaded || (detecting && !open) ? tr('检测中…') : AGENT_LABELS[provider]}<ChevronDown />
    </button>
    {open && <Popover anchor={button} close={() => setOpen(false)} className="agent-menu" label={tr('选择 Agent')} role="menu">
      <div ref={menu} role="none" onKeyDown={key}>
        {(['codex', 'claude'] as const).map(id => {
          const install = installations.find(i => i.provider === id)
          return <button key={id} type="button" role="menuitemradio" aria-checked={id === provider} disabled={id !== provider && (locked || sending)}
            title={install?.executable} onClick={() => { if (id !== provider) setProvider(id); close() }}>
            <i data-agent={id}>{id === 'claude' ? <Burst /> : <Terminal />}</i>
            <span>
              <strong>{AGENT_LABELS[id]}</strong>
              <small data-missing={!install?.available || undefined}>{install?.available ? version(install) : install?.executable ? tr('无法运行') : tr('未安装')}</small>
              {install?.accountLabel && <small className="agent-account">{tr(install.accountLabel)}</small>}
            </span>
            {id === provider && <Check />}
          </button>
        })}
        {locked && <p>{tr('新建会话可切换 Agent')}</p>}
        <hr />
        <button type="button" role="menuitem" className="agent-detect" disabled={busy} aria-disabled={detecting} onClick={() => { if (!detecting) detect() }}>
          <RotateCw className={detecting ? 'step-spin' : undefined} />
          <span role="status">{detecting ? tr('检测中…') : provider === 'codex' ? tr('检测版本与登录账号') : tr('重新检测版本')}</span>
        </button>
      </div>
    </Popover>}
  </>
}
