import { useMemo, useState } from 'react'
import type { AgentAnswer, AgentRequest, GenerationEdit, GenerationGroup } from '@core/agent'
import { AUTO_DURATION, defaultRatio, durationLabel, mediaModel, modelQuality, priceKey, ratiosAt } from '@core/mediaModels'
import { mediaPrice } from '@core/mediaPrice'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { useCapabilities } from '../workbench/MediaPrice'
import { availableModels, ratioLabel, sizeLabel } from '../workbench/generation'
import './generationCard.css'

const kindNames = { image: '图片', video: '视频', audio: '音频' } as const
const units = { image: '张', video: '段', audio: '段' } as const
const qualityNames: Record<string, string> = { low: '低', medium: '中', high: '高' }

/** Keep a group valid when its model changes: a shape or size the new model lacks becomes its nearest default. */
export function fitGroup(g: GenerationGroup): GenerationGroup {
  const model = mediaModel(g.model)
  if (!model || g.kind === 'audio') return g
  const size = g.size && model.sizes.includes(g.size) ? g.size : model.sizes.includes(g.kind === 'image' ? '1K' : '720p') ? (g.kind === 'image' ? '1K' : '720p') : model.sizes[0]
  const fixed = g.kind === 'video' && defaultRatio(model.id, g.mode) === 'auto'
  const shapes = fixed ? ['auto'] : ratiosAt(model, size)
  const aspectRatio = g.aspectRatio && shapes.includes(g.aspectRatio) ? g.aspectRatio : shapes.includes('16:9') ? '16:9' : shapes[0]
  const d = model.duration
  const durationSeconds = g.kind !== 'video' || !d || g.durationSeconds === undefined ? g.durationSeconds
    : g.durationSeconds === AUTO_DURATION && g.count === 1 ? AUTO_DURATION : Math.min(d.max, Math.max(d.min, g.durationSeconds === AUTO_DURATION ? 8 : g.durationSeconds))
  return { ...g, size, aspectRatio, durationSeconds, quality: g.kind === 'image' ? modelQuality(model, model.qualities?.includes(g.quality ?? '') ? g.quality : undefined) : undefined }
}

/** What changed from what the agent asked, so only the user's choices are sent back. A change to a setting the shots differ in sets it for all. */
function changes(before: GenerationGroup, after: GenerationGroup): GenerationEdit {
  const edit: GenerationEdit = {}
  for (const key of ['model', 'aspectRatio', 'size', 'quality', 'durationSeconds', 'generateAudio'] as const)
    if (after[key] !== undefined && after[key] !== before[key]) Object.assign(edit, { [key]: after[key] })
  return edit
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="gen-confirm-field"><span>{label}</span>{children}</label>
}

function Group({ group, value, change, offered }: { group: GenerationGroup; value: GenerationGroup; change: (next: GenerationGroup) => void; offered?: string[] }) {
  const tr = useT(), locale = usePreferences(s => s.locale), caps = useCapabilities()
  const model = mediaModel(value.model)
  const models = availableModels(value.kind, offered).filter(m => !value.mode || !m.modes || m.modes.includes(value.mode))
  const set = (patch: Partial<GenerationGroup>) => change(fitGroup({ ...value, ...patch }))
  const mixed = (key: keyof GenerationGroup) => value.mixed?.includes(key as never) && value[key] === group[key] ? ' ' + tr('（各镜不同）') : ''
  const shapes = !model || value.kind === 'audio' ? [] : value.kind === 'video' && defaultRatio(model.id, value.mode) === 'auto' ? ['auto'] : ratiosAt(model, value.size)
  const price = model && value.size ? mediaPrice(caps?.prices, value.kind, { model: model.id, size: priceKey(model.id, value.size, value.quality), seconds: value.durationSeconds }) : undefined
  const credits = (n: number) => n.toLocaleString(locale) + ' ' + tr('积分')
  const [open, setOpen] = useState(false)
  return <div className="gen-confirm-group">
    <div className="gen-confirm-head"><strong>{tr(kindNames[value.kind])} · {value.count} {tr(units[value.kind])}</strong>
      {price && <span className="gen-confirm-price" title={tr('按当前价格估算')}>{price.total === undefined ? credits(price.rate) + '/' + tr(price.per === 'second' ? '秒' : '分钟')
        : (value.count > 1 ? tr('约') + ' ' : '') + credits(price.total * value.count)}</span>}</div>
    <button type="button" className="gen-confirm-prompt" data-open={open || undefined} onClick={() => setOpen(!open)} title={open ? tr('收起') : tr('展开')}>{value.prompt}</button>
    {!!value.references.length && <p className="gen-confirm-refs">{tr('参考')}：{value.references.join('、')}</p>}
    {value.kind !== 'audio' && model && <div className="gen-confirm-fields">
      <Field label={tr('模型') + mixed('model')}>
        <select value={value.model} onChange={e => set({ model: e.target.value })}>{models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
      </Field>
      {shapes.length > 0 && <Field label={tr('画幅') + mixed('aspectRatio')}>
        <select value={value.aspectRatio} disabled={shapes.length < 2} onChange={e => set({ aspectRatio: e.target.value })}>{shapes.map(r => <option key={r} value={r}>{tr(ratioLabel(r))}</option>)}</select>
      </Field>}
      <Field label={tr(value.kind === 'image' ? '尺寸' : '分辨率') + mixed('size')}>
        <select value={value.size} onChange={e => set({ size: e.target.value })}>{model.sizes.map(s => <option key={s} value={s}>{sizeLabel(s)}</option>)}</select>
      </Field>
      {!!model.qualities?.length && <Field label={tr('质量') + mixed('quality')}>
        <select value={value.quality} onChange={e => set({ quality: e.target.value })}>{model.qualities.map(q => <option key={q} value={q}>{tr(qualityNames[q] ?? q)}</option>)}</select>
      </Field>}
      {value.kind === 'video' && model.duration && <Field label={tr('时长') + mixed('durationSeconds')}>
        <select value={value.durationSeconds} onChange={e => set({ durationSeconds: Number(e.target.value) })}>
          {value.count === 1 && <option value={AUTO_DURATION}>{tr(durationLabel(AUTO_DURATION))}</option>}
          {Array.from({ length: model.duration.max - model.duration.min + 1 }, (_, i) => model.duration!.min + i).map(s => <option key={s} value={s}>{s} {tr('秒')}</option>)}
        </select>
      </Field>}
      {value.kind === 'video' && <Field label={tr('声音') + mixed('generateAudio')}>
        <select value={String(value.generateAudio ?? true)} onChange={e => set({ generateAudio: e.target.value === 'true' })}>
          <option value="true">{tr('生成声音')}</option><option value="false">{tr('无声')}</option>
        </select>
      </Field>}
    </div>}
  </div>
}

/** What the agent is about to generate, with every setting the user may change before paying for it. */
export function GenerationCard({ request, sessionId }: { request: AgentRequest; sessionId: string }) {
  const tr = useT(), caps = useCapabilities()
  const groups = useMemo(() => request.generation ?? [], [request.generation])
  const [values, setValues] = useState(() => groups.map(fitGroup))
  const [quiet, setQuiet] = useState(false), [sending, setSending] = useState(false), [error, setError] = useState('')
  const respond = async (approved: boolean) => {
    setSending(true); setError('')
    const answer: AgentAnswer = approved ? { approved, allowForTurn: quiet || undefined, generation: values.map((v, i) => changes(groups[i], v)) } : { approved }
    try { await window.desktop.agent.answer(sessionId, request.id, answer) }
    catch (e) { setError(String(e)); setSending(false) }
  }
  return <section className="agent-request gen-confirm" role="group" aria-label={tr(request.title)}>
    <h3>{tr(request.title)}</h3>
    {values.map((value, i) => <Group key={i} group={groups[i]} value={value} offered={caps?.models} change={next => setValues(all => all.map((v, n) => n === i ? next : v))} />)}
    {error && <p className="agent-request-error">{error}</p>}
    <div className="agent-request-actions">
      <label className="gen-confirm-quiet"><input type="checkbox" checked={quiet} onChange={e => setQuiet(e.target.checked)} />{tr('本轮不再确认')}</label>
      <button disabled={sending} onClick={() => void respond(false)}>{tr('取消')}</button>
      <button className="primary" disabled={sending} onClick={() => void respond(true)}>{tr('确认生成')}</button>
    </div>
  </section>
}
