import { useState } from 'react'
import type { AgentAnswer, AgentRequest, GenerationGroup } from '@core/agent'
import { AUTO_DURATION, durationLabel, mediaModel } from '@core/mediaModels'
import { groupCost } from '@core/mediaPrice'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { useCapabilities } from '../workbench/MediaPrice'
import { qualityLabel, ratioLabel, sizeLabel } from '../workbench/generation'
import './generationCard.css'

const kindNames = { image: '图片', video: '视频', audio: '音频' } as const
const units = { image: '张', video: '段', audio: '段' } as const

function Group({ group }: { group: GenerationGroup }) {
  const tr = useT(), locale = usePreferences(s => s.locale), caps = useCapabilities()
  const [open, setOpen] = useState(false)
  const credits = (n: number) => n.toLocaleString(locale) + ' ' + tr('积分')
  const cost = groupCost(caps?.prices, group)
  const various = (key: NonNullable<GenerationGroup['mixed']>[number], text: string | undefined) => group.mixed?.includes(key) ? tr('各镜不同') : text
  const seconds = group.durationSeconds === AUTO_DURATION ? tr(durationLabel(AUTO_DURATION)) : group.durationSeconds + ' ' + tr('秒')
  const spec = group.kind === 'audio' ? [] : [
    various('model', mediaModel(group.model)?.label ?? group.model),
    various('aspectRatio', group.aspectRatio && tr(ratioLabel(group.aspectRatio))),
    various('size', group.size && sizeLabel(group.size)),
    group.quality && various('quality', tr(qualityLabel(group.quality))),
    group.kind === 'video' && various('durationSeconds', seconds),
    group.kind === 'video' && various('generateAudio', tr(group.generateAudio === false ? '无声' : '含声音')),
  ]
  return <div className="gen-confirm-group">
    <div className="gen-confirm-head">
      <strong>{tr(kindNames[group.kind])} · {group.count} {tr(units[group.kind])}</strong>
      {cost && <span className="gen-confirm-price">{'total' in cost ? credits(cost.total)
        : credits(cost.rate) + '/' + tr(cost.per === 'second' ? '秒' : '分钟') + ' · ' + tr('按实际时长')}</span>}
    </div>
    {!!spec.filter(Boolean).length && <p className="gen-confirm-spec">{spec.filter(Boolean).join(' · ')}</p>}
    <button type="button" className="gen-confirm-prompt" data-open={open || undefined} onClick={() => setOpen(!open)} title={open ? tr('收起') : tr('展开')}>{group.prompt}</button>
    {!!group.references.length && <p className="gen-confirm-refs">{tr('参考')}：{group.references.join('、')}</p>}
  </div>
}

/** Before paying: what the agent is about to generate, with what and for how much. The agent chose all of it; the user says yes or no. */
export function GenerationCard({ request, sessionId }: { request: AgentRequest; sessionId: string }) {
  const tr = useT(), locale = usePreferences(s => s.locale), caps = useCapabilities()
  const groups = request.generation ?? []
  const [quiet, setQuiet] = useState(false), [sending, setSending] = useState(false), [error, setError] = useState('')
  const costs = groups.map(g => groupCost(caps?.prices, g))
  const total = costs.every(c => c && 'total' in c) ? costs.reduce((n, c) => n + (c && 'total' in c ? c.total : 0), 0) : undefined
  const respond = async (approved: boolean) => {
    setSending(true); setError('')
    const answer: AgentAnswer = approved ? { approved, ...(quiet && { allowForTurn: true }) } : { approved }
    try { await window.desktop.agent.answer(sessionId, request.id, answer) }
    catch (e) { setError(String(e)); setSending(false) }
  }
  return <section className="agent-request gen-confirm" role="group" aria-label={tr(request.title)}>
    <h3>{tr(request.title)}</h3>
    {groups.map((group, i) => <Group key={i} group={group} />)}
    {error && <p className="agent-request-error">{error}</p>}
    <div className="agent-request-actions">
      <label className="gen-confirm-quiet"><input type="checkbox" checked={quiet} onChange={e => setQuiet(e.target.checked)} />{tr('本轮不再确认')}</label>
      <button disabled={sending} onClick={() => void respond(false)}>{tr('取消')}</button>
      <button className="primary" disabled={sending} onClick={() => void respond(true)}>
        {total === undefined ? tr('确认生成') : tr('确认生成') + ' · ' + total.toLocaleString(locale) + ' ' + tr('积分')}
      </button>
    </div>
  </section>
}
