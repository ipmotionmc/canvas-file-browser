import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ImagePlay, LockKeyhole } from 'lucide-react'
import type { MediaChannel, MediaKeyPatch, MediaSettings } from '@core/mediaSettings'
import { DEFAULT_MEDIA_PREFERENCES, MEDIA_PREFERENCES_MAX } from '@core/mediaPreferences'
import { Select } from '../ui/Select'
import { useT } from './i18n'
import './mediaSettings.css'

const options = [{ value: 'ppio', label: 'PPIO' }, { value: 'novita', label: 'Novita' }] as const
const errors = {
  busy: '有生成任务正在运行，请完成后再更换配置。',
  storage: '无法使用本机加密存储，请检查系统钥匙串权限。',
  invalid: '请检查服务商密钥和 R2 配置。密钥至少 8 位，不能包含空格。',
}

export function MediaPanel() {
  const t = useT()
  const [config, setConfig] = useState<MediaSettings>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const read = () => { void window.desktop.mediaSettings.read().then(setConfig).catch(() => setFailed(true)) }
    read()
    return window.desktop.mediaSettings.listen(read)
  }, [])
  if (config?.service) return <><div className="setup-line">
    <div className="setup-symbol"><ImagePlay /></div>
    <div className="setup-description">
      <strong>{t(config.service.connected ? '已连接生成服务' : '暂时无法连接生成服务')}</strong>
      <div>{config.service.url}</div>
      <div>{t('密钥由服务端统一管理，此处无需配置。')}</div>
    </div>
  </div><PromptConfirmation /><Wishes /></>
  return config ? <><KeyEditor initial={config} /><PromptConfirmation /><Wishes /></> : <p>{t(failed ? errors.storage : '正在检测…')}</p>
}

/** Whether a generation first asks if its prompt is right. On by default. */
function PromptConfirmation() {
  const t = useT()
  const [on, set] = useState<boolean>()
  useEffect(() => { void window.desktop.agent.promptConfirmation().then(set).catch(() => set(true)) }, [])
  return <label className="pref-row media-confirm">
    <span>
      {t('生成前确认提示词')}
      <span className="media-confirm-detail">{t('关闭后不再询问提示词，仍会请你确认扣费。')}</span>
    </span>
    <input type="checkbox" role="switch" checked={on ?? true} disabled={on === undefined}
      onChange={e => { const next = e.target.checked; set(next); void window.desktop.agent.setPromptConfirmation(next).catch(() => set(!next)) }} />
  </label>
}

/** What agents are told about how the user likes to generate. Saved a moment after typing, like the switches here. */
function Wishes() {
  const t = useT()
  const [text, set] = useState<string | null>()
  const [state, tell] = useState<'saved' | 'failed'>()
  const pending = useRef<string | null>(undefined), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const flush = () => {
    clearTimeout(timer.current)
    if (pending.current === undefined) return
    const next = pending.current
    pending.current = undefined
    window.desktop.agent.setMediaPreferences(next).then(() => tell('saved'), () => tell('failed'))
  }
  const change = (next: string | null) => { set(next); tell(undefined); pending.current = next; clearTimeout(timer.current); timer.current = setTimeout(flush, 600) }
  useEffect(() => {
    void window.desktop.agent.mediaPreferences().then(set).catch(() => tell('failed'))
    return flush
  }, [])
  const standard = t(DEFAULT_MEDIA_PREFERENCES), custom = typeof text === 'string'
  return <div className="media-wishes">
    <label htmlFor="media-wishes">{t('生成偏好')}</label>
    <p>{t('Agent 生成图片、视频和音频前会照着这段话做。不想被问的，删掉那一行；也可以写上自己的习惯，比如默认用哪个模型。对所有项目和对话生效，扣费仍会请你确认。')}</p>
    <textarea id="media-wishes" rows={11} maxLength={MEDIA_PREFERENCES_MAX} disabled={text === undefined} value={custom ? text : text === null ? standard : ''}
      placeholder={t('比如：图片默认用 GPT Image 2，横版 16:9；视频每次先问我用哪个模型。')} onChange={e => change(e.target.value)} onBlur={flush} />
    <div className="media-wishes-foot">
      <span role="status">{state === 'failed' ? t('没有保存，请重试') : state === 'saved' ? t('已保存，下一条消息起生效') : ''}</span>
      <button type="button" disabled={!custom || text === standard} onClick={() => { change(null); flush() }}>{t('恢复默认')}</button>
    </div>
  </div>
}

function KeyEditor({ initial }: { initial: MediaSettings }) {
  const t = useT()
  const form = useRef<HTMLFormElement>(null)
  const [current, set] = useState(initial)
  const [image, chooseImage] = useState(initial.imageProvider)
  const [video, chooseVideo] = useState(initial.videoProvider)
  const [separate, split] = useState(image !== video)
  const [saving, save] = useState(false)
  const [message, notify] = useState('')
  const [confirm, ask] = useState(false)
  const [advanced, expand] = useState(false)

  async function apply(patch: MediaKeyPatch | null) {
    if (saving) return
    save(true)
    ask(false)
    try {
      const state = await window.desktop.mediaSettings.save(patch)
      if (state.error) return notify(errors[state.error])
      form.current?.reset()
      set(state)
      chooseImage(state.imageProvider)
      chooseVideo(state.videoProvider)
      split(state.imageProvider !== state.videoProvider)
      expand(false)
      notify(patch ? '已保存，下一次生成时生效。' : '已移除在此处保存的密钥。')
    } catch { notify(errors.storage) }
    finally { save(false) }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const read = (name: string) => String(data.get(name) ?? '').trim()
    const patch: MediaKeyPatch = { imageProvider: image, videoProvider: separate ? video : image }
    for (const id of ['ppio', 'novita'] as const) if (read(id)) patch[id] = read(id)
    const storage = { accountId: read('accountId'), accessKeyId: read('accessKeyId'),
      secretAccessKey: read('secretAccessKey'), bucket: read('bucket') }
    if (Object.values(storage).some(Boolean)) {
      if (!Object.values(storage).every(Boolean)) return notify('更换 R2 配置时请填写全部四项。')
      patch.storage = storage
    }
    if (!(patch[image] || current[image] || patch[patch.videoProvider] || current[patch.videoProvider]))
      return notify('请先填写所选服务商的 API Key。')
    void apply(patch)
  }
  const provider = (value: MediaChannel, onChange: (v: MediaChannel) => void, label: string) =>
    <div className="pref-row">{t(label)}<Select label={t(label)} value={value} options={options}
      onChange={value => { notify(''); onChange(value) }} /></div>
  const keyInput = (name: string, title: string, saved = false) =>
    <label className="media-key" key={name}>{title}
      <input type="password" name={name} autoComplete="off" spellCheck={false} maxLength={4096}
        placeholder={saved ? t('已配置，留空保留') : t('粘贴或输入') + ' ' + title} />
    </label>
  return <form className="media-editor" ref={form} autoComplete="off" onSubmit={submit} onInput={() => notify('')}>
    <p className="media-hint"><LockKeyhole />{t('密钥仅加密保存在本机。生成费用由所选服务商收取。')}</p>
    {!current.locked && <>
      {provider(image, chooseImage, separate ? '图片生成' : '图片与视频')}
      {separate && provider(video, chooseVideo, '视频生成')}
      <label className="media-choice"><input type="checkbox" checked={separate}
        onChange={e => { split(e.target.checked); chooseVideo(image === 'ppio' ? 'novita' : 'ppio') }} />
        {t('为视频单独选择服务商')}</label>
      {options.filter(o => o.value === image || (separate && o.value === video))
        .map(o => keyInput(o.value, o.label + ' API Key', current[o.value]))}
      <details open={advanced} onToggle={e => expand(e.currentTarget.open)}>
        <summary>{t('视频参考素材 · R2 存储')}{current.storage && ' · ' + t('已配置')}</summary>
        <p>{t('仅在视频使用参考素材时需要。纯文本生成视频和图片生成可跳过。')}</p>
        <div className="media-r2">
          {keyInput('accountId', 'Account ID', current.storage)}
          {keyInput('bucket', 'Bucket', current.storage)}
          {keyInput('accessKeyId', 'Access Key ID', current.storage)}
          {keyInput('secretAccessKey', 'Secret Access Key', current.storage)}
        </div>
      </details>
    </>}
    {(current.locked || message) && <p role="status">{t(current.locked ? errors.storage : message)}</p>}
    {confirm && <p>{t('移除本机保存的密钥？已有的环境配置会继续生效。')}</p>}
    <div className="media-buttons">
      {current.saved && <button type="button" disabled={saving}
        onClick={() => confirm ? void apply(null) : ask(true)}>{t(confirm ? '确认移除' : '移除本机密钥')}</button>}
      {confirm ? <button type="button" onClick={() => ask(false)}>{t('取消')}</button>
        : !current.locked && <button type="submit" disabled={saving}>{t('保存配置')}</button>}
    </div>
  </form>
}
