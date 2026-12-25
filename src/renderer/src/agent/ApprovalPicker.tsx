import { useRef, useState } from 'react'
import { ChevronDown, ShieldCheck, ShieldAlert } from 'lucide-react'
import type { ApprovalMode } from '@core/agent'
import { Select } from '../ui/Select'
import { useT } from '../preferences/i18n'
import { toast } from '../ui/ops'
import { useAgent } from './store'

/** "always" is the app setting for every conversation; the rest are this conversation's own. */
type Choice = ApprovalMode | 'always'
const RANK: Record<Choice, number> = { ask: 0, turn: 1, session: 2, always: 3 }

export function ApprovalPicker({ id, cwd }: { id?: string; cwd: string }) {
  const tr = useT()
  const always = useAgent(s => s.autoApprove)
  const own = useAgent(s => id ? s.approvalModes[id] ?? 'ask' : s.newApproval)
  const mode: Choice = always ? 'always' : own
  const sending = useAgent(s => s.sending)
  const [choice, setChoice] = useState<Choice>('ask')
  const confirm = useRef<HTMLDialogElement>(null)
  const options = [
    { value: 'ask', label: tr('按需确认') },
    { value: 'turn', label: tr('本轮自动批准') },
    { value: 'session', label: tr('本次会话自动批准') },
    { value: 'always', label: tr('所有会话自动批准') },
  ] as const
  async function apply(next: Choice) {
    confirm.current?.close()
    try {
      // Leaving the app setting turns it off for every conversation, then sets this one.
      if ((next === 'always') !== always) {
        await window.desktop.agent.setAutoApprove(next === 'always')
        useAgent.setState({ autoApprove: next === 'always' })
      }
      if (next === 'always') return
      if (id) await window.desktop.agent.setApprovalMode(id, next)
      else useAgent.setState({ newApproval: next })
    } catch (error) { toast(String(error), { kind: 'bad' }) }
  }
  function choose(next: Choice) {
    // Asking for less needs no warning.
    if (RANK[next] <= RANK[mode]) return void apply(next)
    setChoice(next)
    confirm.current?.showModal()
  }
  const title = tr('操作授权') + ' · ' + options.find(o => o.value === mode)!.label
  const label = { ask: tr('授权'), turn: tr('本轮自动'), session: tr('会话自动'), always: tr('全部自动') }[mode]
  return <>
    <Select<Choice> className="agent-approval" label={title} title={title}
      options={options} value={mode} onChange={choose} disabled={sending}
      trigger={<>{mode === 'ask' ? <ShieldCheck /> : <ShieldAlert />}
        <span>{label}</span>
        <ChevronDown /></>} />
    <dialog ref={confirm} className="agent-approval-confirm" aria-labelledby="agent-approval-title">
      <h3 id="agent-approval-title">{options.find(o => o.value === choice)!.label}</h3>
      {choice !== 'always' && <div title={cwd}>{cwd}</div>}
      <p>{tr('将自动批准当前和后续的本地命令与项目内文件修改；使用 Claude Code 时，联网、项目外文件读写等其他工具请求也会自动批准。这些操作可能删除文件、访问项目外的数据或联网，请只在可信任务中开启。')}</p>
      <p>{choice === 'turn' ? tr('本轮任务结束后恢复按需确认。')
        : choice === 'session' ? tr('只对这一条会话生效，重启客户端后恢复按需确认。')
        : tr('对所有项目的所有会话生效，包括以后新建的，重启客户端后仍然有效。可以随时在这里改回按需确认。')}</p>
      <footer>
        <button type="button" onClick={() => confirm.current?.close()}>{tr('取消')}</button>
        <button type="button" onClick={() => void apply(choice)}>{tr('开启自动批准')}</button>
      </footer>
    </dialog>
  </>
}
