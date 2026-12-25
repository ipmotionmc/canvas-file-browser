import { useEffect } from 'react'
import { Brain, ChevronDown } from 'lucide-react'
import { agentBusy, findModel, type AgentProvider, type AgentSession } from '@core/agent'
import { Select } from '../ui/Select'
import { useT } from '../preferences/i18n'
import { newEffort, newModel, useAgent } from './store'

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

const EFFORT_LABELS: Record<string, string> = { none: '不思考', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高', ultra: '极限', persistent: '持续' }
/** Levels that do more than think harder say so in the list. */
const EFFORT_HINTS: Record<string, string> = { ultra: '最高强度，自动拆分子任务', persistent: '长时间持续工作' }

/** How hard the model thinks. Shown only for a model that says which levels it takes. */
export function EffortPicker({ session, provider }: { session?: AgentSession; provider: AgentProvider }) {
  const tr = useT()
  const models = useAgent(s => s.models[provider])
  const pickedModel = useAgent(s => newModel(s, provider))
  const picked = useAgent(s => newEffort(s, provider))
  const sending = useAgent(s => s.sending)
  const { setEffort } = useAgent.getState()
  const id = session ? session.model ?? session.usedModel : pickedModel
  const row = id ? findModel(models, id) : models?.find(m => m.isDefault)
  if (!row?.efforts?.length) return null
  const current = session ? session.effort : picked
  const name = (effort: string) => tr(EFFORT_LABELS[effort] ?? effort)
  const fallback = row.defaultEffort ? name(row.defaultEffort) + ' · ' + tr('默认') : tr('默认')
  const options = [{ value: '', label: fallback }, ...row.efforts.map(e => ({ value: e, label: EFFORT_HINTS[e] ? name(e) + ' · ' + tr(EFFORT_HINTS[e]) : name(e) }))]
  if (current && !row.efforts.includes(current)) options.push({ value: current, label: name(current) })
  const busy = !!session && agentBusy(session.status)
  const shown = current ? name(current) : row.defaultEffort ? name(row.defaultEffort) : tr('默认')
  const label = tr('思考强度') + ' · ' + shown
  return <Select className="agent-model agent-effort" label={label} title={busy ? label + '\n' + tr('任务结束后可切换思考强度') : label}
    options={options} value={current ?? ''} onChange={value => void setEffort(value || null)} disabled={sending || busy}
    trigger={<><Brain /><span>{shown}</span><ChevronDown /></>} />
}
