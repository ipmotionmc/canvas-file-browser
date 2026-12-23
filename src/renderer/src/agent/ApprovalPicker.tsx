import { useRef, useState } from 'react'
import { ChevronDown, ShieldCheck, ShieldAlert } from 'lucide-react'
import type { ApprovalMode } from '@core/agent'
import { Select } from '../ui/Select'
import { useT } from '../preferences/i18n'
import { toast } from '../ui/ops'
import { useAgent } from './store'

export function ApprovalPicker({ id, cwd }: { id?: string; cwd: string }) {
  const tr = useT()
  const mode = useAgent(s => id ? s.approvalModes[id] ?? 'ask' : s.newApproval)
  const sending = useAgent(s => s.sending)
  const [choice, setChoice] = useState<ApprovalMode>('ask')
  const confirm = useRef<HTMLDialogElement>(null)
  const options = [
    { value: 'ask', label: tr('按需确认') },
    { value: 'turn', label: tr('本轮自动批准') },
    { value: 'session', label: tr('本次会话自动批准') },
  ] as const
  async function apply(next: ApprovalMode) {
    confirm.current?.close()
    try {
      if (id) await window.desktop.agent.setApprovalMode(id, next)
      else useAgent.setState({ newApproval: next })
    } catch (error) { toast(String(error), { kind: 'bad' }) }
  }
  function choose(next: ApprovalMode) {
    if (next === 'ask' || mode === 'session') return void apply(next)
    setChoice(next)
    confirm.current?.showModal()
  }
  const title = tr('操作授权') + ' · ' + options.find(o => o.value === mode)!.label
  return <>
    <Select<ApprovalMode> className="agent-approval" label={title} title={title}
      options={options} value={mode} onChange={choose} disabled={sending}
      trigger={<>{mode === 'ask' ? <ShieldCheck /> : <ShieldAlert />}
        <span>{mode === 'ask' ? tr('授权') : mode === 'turn' ? tr('本轮自动') : tr('会话自动')}</span>
        <ChevronDown /></>} />
    <dialog ref={confirm} className="agent-approval-confirm" aria-labelledby="agent-approval-title">
      <h3 id="agent-approval-title">{choice === 'turn' ? tr('本轮自动批准') : tr('本次会话自动批准')}</h3>
      <div title={cwd}>{cwd}</div>
      <p>{tr('将自动批准当前和后续的本地命令与项目内文件修改；使用 Claude Code 时，联网、项目外文件读写等其他工具请求也会自动批准。这些操作可能删除文件、访问项目外的数据或联网，请只在可信任务中开启。')}</p>
      <p>{choice === 'turn' ? tr('本轮任务结束后恢复按需确认。') : tr('只对这一条会话生效，重启客户端后恢复按需确认。')}</p>
      <footer>
        <button type="button" onClick={() => confirm.current?.close()}>{tr('取消')}</button>
        <button type="button" onClick={() => void apply(choice)}>{tr('开启自动批准')}</button>
      </footer>
    </dialog>
  </>
}
