import { useEffect } from 'react'
import { ChevronDown } from 'lucide-react'
import { agentBusy, findModel, type AgentProvider, type AgentSession } from '@core/agent'
import { Select } from '../ui/Select'
import { useT } from '../preferences/i18n'
import { newModel, useAgent } from './store'

export function ModelPicker({ session, provider }: { session?: AgentSession; provider: AgentProvider }) {
  const tr = useT()
  const models = useAgent(s => s.models[provider])
  const error = useAgent(s => s.modelErrors[provider])
  const picked = useAgent(s => newModel(s, provider))
  const sending = useAgent(s => s.sending)
  const cli = useAgent(s => s.installations.find(i => i.provider === provider && i.available))
  const { loadModels, setModel } = useAgent.getState()
  useEffect(() => { if (cli) void loadModels(provider) }, [provider, cli?.executable, cli?.version])
  if (!cli) return null
  const current = session ? session.model ?? session.usedModel : picked
  // A conversation from before this picker may resume on an older model. Say so only once the CLI reports it.
  const unknown = !current && !!session?.providerSessionId
  const row = current ? findModel(models, current) : unknown ? undefined : models?.find(m => m.isDefault)
  const name = row?.label ?? current ?? tr('默认模型')
  if (!models) return <button type="button" className="agent-model" disabled={!error} onClick={() => void loadModels(provider, true)}
    aria-label={tr('模型') + ' · ' + name} title={error ? tr('模型列表读取失败，点击重试') + '\n' + error : tr('正在读取模型列表…')}>
    <span>{name}</span>
  </button>
  const options = models.map(m => ({ value: m.id, label: m.isDefault ? m.label + ' · ' + tr('默认') : m.label }))
  if (current && !row) options.unshift({ value: current, label: current })
  const busy = !!session && agentBusy(session.status)
  const label = tr('模型') + ' · ' + name
  return <Select className="agent-model" label={label} title={busy ? label + '\n' + tr('任务结束后可切换模型') : label}
    options={options} value={row?.id ?? current ?? ''} onChange={id => void setModel(id)} disabled={sending || busy}
    trigger={<><span>{name}</span><ChevronDown /></>} />
}
