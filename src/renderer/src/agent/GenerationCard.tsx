import { useState } from 'react'
import type { AgentAnswer, AgentRequest, GenerationChoice, GenerationGroup } from '@core/agent'
import { AUTO_DURATION, durationLabel, mediaModel, modelQuality, modelsFor, sizeAfterSwitch, sizesFor } from '@core/mediaModels'
import { groupCost } from '@core/mediaPrice'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { useCapabilities } from '../workbench/MediaPrice'
import { qualityLabel, ratioLabel, sizeLabel } from '../workbench/generation'
import './generationCard.css'

const kindNames = { image: '图片', video: '视频', audio: '音频' } as const
const units = { image: '张', video: '段', audio: '段' } as const

/** The group's jobs as they will be sent with the user's pick. */
export const withChoice = (group: GenerationGroup, choice: GenerationChoice | null) =>
  choice ? group.jobs.map(job => ({ ...job, model: choice.model, size: choice.size ?? job.size, quality: choice.quality })) : group.jobs

function Group({ group, choice, choose, offered }: { group: GenerationGroup; choice: GenerationChoice | null; choose: (c: GenerationChoice | null) => void; offered?: string[] }) {
  const tr = useT(), locale = usePreferences(s => s.locale), caps = useCapabilities()
  const [open, setOpen] = useState(false)
  const credits = (n: number) => n.toLocaleString(locale) + ' ' + tr('积分')
  const jobs = withChoice(group, choice)
  const cost = groupCost(caps?.prices, { kind: group.kind, jobs })
  const kind = group.kind
  // Several shots may name different models or sizes: the agent's own until the user picks one for all.
  const mixedModel = !choice && group.mixed?.includes('model'), mixedSize = !choice && group.mixed?.includes('size')
  const modelId = choice?.model ?? group.model, model = mediaModel(modelId)
  const models = kind === 'audio' ? [] : modelsFor(kind, group.jobs, offered)
  const sizes = kind === 'audio' || !model ? [] : sizesFor(modelId, kind, group.jobs)
  const size = choice?.size ?? group.size, quality = choice ? choice.quality : group.quality
  const pick = (next: Partial<GenerationChoice>) => {
    const id = next.model ?? modelId, m = mediaModel(id)!
    const s = next.size ?? sizeAfterSwitch(id, kind, group.jobs, size)
    const q = modelQuality(m, next.quality ?? (m.qualities?.includes(quality ?? '') ? quality : undefined))
    // Back to exactly what the agent asked: no pick at all.
    const same = id === group.model && s === group.size && q === group.quality && !group.mixed?.some(k => k === 'model' || k === 'size' || k === 'quality')
    choose(same ? null : { model: id, size: s, ...(q && { quality: q }) })
  }
  const various = (key: NonNullable<GenerationGroup['mixed']>[number], text: string | undefined) => group.mixed?.includes(key) ? tr('各镜不同') : text
  const seconds = group.durationSeconds === AUTO_DURATION ? tr(durationLabel(AUTO_DURATION)) : group.durationSeconds + ' ' + tr('秒')
  const fixed = kind === 'audio' ? [] : [
    various('aspectRatio', group.aspectRatio && tr(ratioLabel(group.aspectRatio))),
    kind === 'video' && various('durationSeconds', seconds),
    kind === 'video' && various('generateAudio', tr(group.generateAudio === false ? '无声' : '含声音')),
  ].filter(Boolean)
  return <div className="gen-confirm-group">
    <div className="gen-confirm-head">
      <strong>{tr(kindNames[kind])} · {group.count} {tr(units[kind])}</strong>
      {cost && <span className="gen-confirm-price">{'total' in cost ? credits(cost.total)
        : credits(cost.rate) + '/' + tr(cost.per === 'second' ? '秒' : '分钟') + ' · ' + tr('按实际时长')}</span>}
    </div>
    {kind !== 'audio' && <div className="gen-confirm-picks">
      <select aria-label={tr('模型')} value={mixedModel ? '' : modelId} disabled={models.length < 2 && !mixedModel} onChange={e => pick({ model: e.target.value })}>
        {mixedModel && <option value="" disabled>{tr('各镜不同')}</option>}
        {models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>
      <select aria-label={tr(kind === 'image' ? '尺寸' : '分辨率')} value={mixedSize ? '' : size} disabled={sizes.length < 2 && !mixedSize} onChange={e => pick({ size: e.target.value })}>
        {mixedSize && <option value="" disabled>{tr('各镜不同')}</option>}
        {sizes.map(s => <option key={s} value={s}>{sizeLabel(s)}</option>)}
      </select>
      {!!model?.qualities?.length && <select aria-label={tr('质量')} value={quality} onChange={e => pick({ quality: e.target.value })}>
        {model.qualities.map(q => <option key={q} value={q}>{tr(qualityLabel(q))}</option>)}
      </select>}
      {!!fixed.length && <span className="gen-confirm-fixed">{fixed.join(' · ')}</span>}
    </div>}
    <button type="button" className="gen-confirm-prompt" data-open={open || undefined} onClick={() => setOpen(!open)} title={open ? tr('收起') : tr('展开')}>{group.prompt}</button>
    {!!group.references.length && <p className="gen-confirm-refs">{tr('参考')}：{group.references.join('、')}</p>}
  </div>
}

/** Before paying: what the agent is about to generate and for how much. The prompt, shape and length are the agent's; the user may
 * pick another model, size or tier among those that can make it, then says yes or no. */
export function GenerationCard({ request, sessionId }: { request: AgentRequest; sessionId: string }) {
  const tr = useT(), locale = usePreferences(s => s.locale), caps = useCapabilities()
  const groups = request.generation ?? []
  const [choices, setChoices] = useState<(GenerationChoice | null)[]>(() => groups.map(() => null))
  const [quiet, setQuiet] = useState(false), [sending, setSending] = useState(false), [error, setError] = useState('')
  const costs = groups.map((g, i) => groupCost(caps?.prices, { kind: g.kind, jobs: withChoice(g, choices[i]) }))
  const total = costs.every(c => c && 'total' in c) ? costs.reduce((n, c) => n + (c && 'total' in c ? c.total : 0), 0) : undefined
  const respond = async (approved: boolean) => {
    setSending(true); setError('')
    const answer: AgentAnswer = approved ? { approved, ...(quiet && { allowForTurn: true }), ...(choices.some(Boolean) && { generation: choices }) } : { approved }
    try { await window.desktop.agent.answer(sessionId, request.id, answer) }
    catch (e) { setError(String(e)); setSending(false) }
  }
  return <section className="agent-request gen-confirm" role="group" aria-label={tr(request.title)}>
    <h3>{tr(request.title)}</h3>
    {groups.map((group, i) => <Group key={i} group={group} choice={choices[i]} offered={caps?.models}
      choose={c => setChoices(all => all.map((v, n) => n === i ? c : v))} />)}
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
