import { useRef, type ReactNode } from 'react'
import { Check, ChevronDown, SlidersHorizontal, Sparkle } from 'lucide-react'
import { AUTO_DURATION, durationLabel, mediaModel, type MediaModel } from '@core/mediaModels'
import type { SeedRef } from '@core/seed'
import { useT } from '../preferences/i18n'
import { Popover } from '../ui/Popover'
import { kindOf, qualityLabel, ratioLabel, ratioOf, sizeLabel, ratiosOf, referenceIssue, type Mode, type Settings } from './generation'
import './generation.css'

const tabs = { video: '参考生成', frames: '首尾帧' } as const
const seconds = (tr: (text: string) => string, value: number) => value === AUTO_DURATION ? tr(durationLabel(value)) : value + ' ' + tr('秒')

/** A node is an image, a video or an audio from the start. Only a video can be made in two ways. */
export function VideoTabs({ mode, refs, model, choose }: { mode: Mode; refs: SeedRef[]; model: string; choose: (mode: Mode) => void }) {
  const tr = useT()
  return <div className="gen-tabs" role="tablist" aria-label={tr('创作方式')}>
    {(['video', 'frames'] as const).map(item => {
      const issue = item === mode ? undefined : referenceIssue(item, refs, model)
      return <button key={item} type="button" role="tab" aria-selected={item === mode} disabled={!!issue} title={issue && tr(issue)} onClick={() => choose(item)}>
        {tr(tabs[item])}
      </button>
    })}
  </div>
}

function RatioIcon({ ratio }: { ratio: string }) {
  if (ratio === 'auto') return <i className="gen-ratio" data-auto style={{ width: 14, height: 14 }} />
  const [w, h] = ratio.split(':').map(Number), scale = 16 / Math.max(w, h)
  return <i className="gen-ratio" style={{ width: Math.max(4, w * scale), height: Math.max(4, h * scale) }} />
}
function Section({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  return <section><div className="gen-label"><span>{label}</span>{value && <output>{value}</output>}</div>{children}</section>
}
function Chips({ label, options, value, choose }: { label: string; options: { value: string; label: string }[]; value: string; choose: (value: string) => void }) {
  return <div className="gen-chips" role="radiogroup" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" role="radio" aria-checked={option.value === value} onClick={() => choose(option.value)}>{option.label}</button>)}
  </div>
}
function Switch({ label, hint, checked, change }: { label: string; hint?: string; checked: boolean; change: (value: boolean) => void }) {
  return <button type="button" className="gen-switch" role="switch" aria-checked={checked} onClick={() => change(!checked)}>
    <span>{label}{hint && <small>{hint}</small>}</span><i />
  </button>
}
function Slider({ label, min, max, value, text, disabled, change }: { label: string; min: number; max: number; value: number; text: string; disabled?: boolean; change: (value: number) => void }) {
  // A signed value grows from its zero mark, so an untouched slider looks untouched.
  const at = (v: number) => (Math.min(max, Math.max(min, v)) - min) / (max - min) * 100
  const origin = min < 0 ? at(0) : 0, position = at(value)
  return <input type="range" className="gen-slider" aria-label={label} aria-valuetext={text} min={min} max={max} value={value} data-off={disabled}
    style={{ '--from': Math.min(origin, position) + '%', '--to': Math.max(origin, position) + '%' } as React.CSSProperties} onChange={event => change(Number(event.target.value))} />
}
const signed = (value: number) => (value > 0 ? '+' : '') + value

export function SettingsButton({ mode, locked, settings, open, toggle, change: set }: {
  /** The file name, and with it the audio format, is fixed while editing a saved draft. */
  locked: boolean; mode: Mode; settings: Settings; open: boolean; toggle: (open: boolean) => void; change: (patch: Partial<Settings>) => void
}) {
  const tr = useT()
  const button = useRef<HTMLButtonElement>(null)
  const model = mediaModel(settings.model)!, kind = kindOf(mode)
  const ratio = ratioOf(mode, settings), ratios = ratiosOf(mode, model, settings.size)
  const tuned = [settings.speechRate, settings.pitch, settings.loudness].some(Boolean)
  const summary = kind === 'audio' ? [settings.size.toUpperCase(), tuned ? tr('已调音') : '', settings.subtitles ? tr('字幕') : '']
    : [tr(ratioLabel(ratio)), sizeLabel(settings.size), kind === 'image' && settings.quality ? tr(qualityLabel(settings.quality)) : '', kind === 'video' ? seconds(tr, settings.seconds) : '', settings.thinking ? tr('深度思考') : '', settings.search ? tr('联网搜索') : '']
  const lastSeconds = useRef(settings.seconds > 0 ? settings.seconds : 8)
  if (settings.seconds > 0) lastSeconds.current = settings.seconds
  return <>
    <button ref={button} type="button" className="gen-summary" aria-label={tr('生成参数')} aria-haspopup="dialog" aria-expanded={open} onClick={() => toggle(!open)}>
      {kind === 'audio' ? <SlidersHorizontal /> : <RatioIcon ratio={ratio} />}
      <span>{summary.filter(Boolean).join(' · ')}</span><ChevronDown />
    </button>
    {open && <Popover anchor={button} close={() => toggle(false)} className="gen-settings" label={tr('生成参数')}>
      {!!ratios.length && <Section label={tr('画幅')} value={ratios.length === 1 ? tr('跟随首帧') : undefined}>
        {ratios.length > 1 && <div className="gen-ratios" role="radiogroup" aria-label={tr('画幅')}>
          {ratios.map(item => <button key={item} type="button" role="radio" aria-checked={item === ratio} onClick={() => set({ ratio: item })}>
            <span><RatioIcon ratio={item} /></span>{tr(ratioLabel(item))}
          </button>)}
        </div>}
      </Section>}
      {!(kind === 'audio' && locked) && <Section label={tr({ image: '尺寸', video: '分辨率', audio: '格式' }[kind])}>
        <Chips label={tr('尺寸')} value={settings.size} choose={size => set({ size })}
          options={model.sizes.map(value => ({ value, label: kind === 'audio' ? value.toUpperCase() : sizeLabel(value) }))} />
      </Section>}
      {kind === 'image' && !!model.qualities?.length && <Section label={tr('质量')}>
        <Chips label={tr('质量')} value={settings.quality} choose={quality => set({ quality })}
          options={model.qualities.map(value => ({ value, label: tr(qualityLabel(value)) }))} />
      </Section>}
      {model.duration && <Section label={tr('时长')} value={seconds(tr, settings.seconds)}>
        <div className="gen-duration">
          <Slider label={tr('时长')} min={model.duration.min} max={model.duration.max} value={lastSeconds.current} text={durationLabel(settings.seconds)}
            disabled={settings.seconds === AUTO_DURATION} change={value => set({ seconds: value })} />
          {!model.fixedDuration && <button type="button" className="gen-auto" aria-pressed={settings.seconds === AUTO_DURATION} title={tr('由模型决定合适的时长')}
            onClick={() => set({ seconds: settings.seconds === AUTO_DURATION ? lastSeconds.current : AUTO_DURATION })}>{tr('自动')}</button>}
        </div>
      </Section>}
      {kind === 'audio' && <>
        <Section label={tr('语速')} value={signed(settings.speechRate)}><Slider label={tr('语速')} min={-50} max={100} value={settings.speechRate} text={signed(settings.speechRate)} change={speechRate => set({ speechRate })} /></Section>
        <Section label={tr('音调')} value={signed(settings.pitch)}><Slider label={tr('音调')} min={-12} max={12} value={settings.pitch} text={signed(settings.pitch)} change={pitch => set({ pitch })} /></Section>
        <Section label={tr('音量')} value={signed(settings.loudness)}><Slider label={tr('音量')} min={-50} max={100} value={settings.loudness} text={signed(settings.loudness)} change={loudness => set({ loudness })} /></Section>
        <Switch label={tr('另存字幕')} hint={tr('人声台词的 SRT 文件')} checked={settings.subtitles} change={subtitles => set({ subtitles })} />
        {tuned && <button type="button" className="gen-reset" onClick={() => set({ speechRate: 0, pitch: 0, loudness: 0 })}>{tr('恢复原声')}</button>}
      </>}
      {kind === 'video' && <>
        <Switch label={tr('生成声音')} hint={tr('对白、音效和配乐')} checked={settings.sound} change={sound => set({ sound })} />
        <Switch label={tr('另存尾帧')} hint={tr('用来衔接下一个镜头')} checked={settings.lastFrame} change={lastFrame => set({ lastFrame })} />
      </>}
      {model.thinking && <Switch label={tr('深度思考')} hint={tr('适合复杂构图和画面文字，耗时更长')} checked={settings.thinking} change={thinking => set({ thinking })} />}
      {model.search && <Switch label={tr('联网搜索')} hint={tr('参考最新的真实信息')} checked={settings.search} change={search => set({ search })} />}
    </Popover>}
  </>
}

const captions: Record<string, string> = {
  'seedance-2.6': '最新一代 · 30 秒 · 4K',
  'seedance-2.6-flash': '轻量快速 · 30 秒 · 1080p',
  'seedance-2.5': '画质优先 · 30 秒 · 4K',
  'seedance-2.5-flash': '轻量快速 · 30 秒 · 720p',
  'seedance-2.0': '画质优先 · 15 秒 · 4K',
  'seedance-2.0-fast': '速度更快 · 15 秒 · 720p',
  'seedance-2.0-mini': '费用更低 · 15 秒 · 720p',
  'pixverse-v7': '费用更低 · 60 秒 · 2K',
  'gpt-image-2': '擅长文字和版式 · 可选质量',
  'nano-banana-2': '速度快 · 4K',
}
export function ModelButton({ models, value, open, issue, toggle, choose }: { models: MediaModel[]; issue: (id: string) => string | undefined; value: string; open: boolean; toggle: (open: boolean) => void; choose: (id: string) => void }) {
  const tr = useT()
  const button = useRef<HTMLButtonElement>(null)
  const label = mediaModel(value)?.label ?? value
  if (models.length < 2) return <span className="gen-model"><Sparkle />{label}</span>
  return <>
    <button ref={button} type="button" className="gen-model" aria-label={tr('模型') + ' · ' + label} aria-haspopup="menu" aria-expanded={open} onClick={() => toggle(!open)}>
      <Sparkle /><span>{label}</span><ChevronDown />
    </button>
    {open && <Popover anchor={button} close={() => toggle(false)} className="gen-menu" label={tr('模型')} role="menu">
      {models.map(model => <button key={model.id} type="button" role="menuitemradio" aria-checked={model.id === value} disabled={model.id !== value && !!issue(model.id)} onClick={() => { choose(model.id); toggle(false) }}>
        <span>{model.label}<small>{tr((model.id !== value && issue(model.id)) || (captions[model.id] ?? ''))}</small></span>{model.id === value && <Check />}
      </button>)}
    </Popover>}
  </>
}
