import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ImagePlay, LockKeyhole, X } from 'lucide-react'
import type { MediaChannel, MediaKeyPatch, MediaSettings } from '@core/mediaSettings'
import { Select } from '../ui/Select'
import { useT } from './i18n'
import './mediaSettings.css'

const options = [{ value: 'ppio', label: 'PPIO' }, { value: 'novita', label: 'Novita' }] as const
const errors = {
  busy: '有生成任务正在运行，请完成后再更换配置。',
  storage: '无法使用本机加密存储，请检查系统钥匙串权限。',
  invalid: '请检查服务商密钥和 R2 配置。密钥至少 8 位，不能包含空格。',
}

export function WelcomeMedia() {
  const t = useT()
  const [config, setConfig] = useState<MediaSettings>()
  const [open, show] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { void window.desktop.mediaSettings.read().then(setConfig).catch(() => {}) }, [])
  useEffect(() => { if (open) dialog.current?.showModal() }, [open])
  const image = config?.[config.imageProvider], video = config?.[config.videoProvider]
  return <>
    <div className="setup-line welcome-media">
      <div className="setup-symbol"><ImagePlay /></div>
      <div className="setup-description">
        <strong>{t('生成服务')}</strong> <small>{t('可选')}</small>
        <div>{t(config?.locked ? errors.storage : image && video ? '已配置图片和视频服务'
          : image ? '已配置图片服务' : video ? '已配置视频服务' : '用自己的 API Key 生成图片和视频，也可以稍后设置。')}</div>
      </div>
      <button onClick={() => show(true)}>{t(image || video ? '管理密钥' : '添加密钥')}</button>
    </div>
    {open && <dialog ref={dialog} className="media-dialog" aria-label={t('生成服务')} onCancel={() => show(false)}>
      <header><strong>{t('生成服务')}</strong><button aria-label={t('关闭')} onClick={() => show(false)}><X /></button></header>
      <MediaPanel done={saved => { setConfig(saved); show(false) }} />
    </dialog>}
  </>
}

export function MediaPanel({ done }: { done?: (state: MediaSettings) => void }) {
  const t = useT()
  const [config, setConfig] = useState<MediaSettings>()
  const [failed, setFailed] = useState(false)
  useEffect(() => { void window.desktop.mediaSettings.read().then(setConfig).catch(() => setFailed(true)) }, [])
  return config ? <KeyEditor initial={config} done={done} /> : <p>{t(failed ? errors.storage : '正在检测…')}</p>
}

function KeyEditor({ initial, done }: { initial: MediaSettings; done?: (state: MediaSettings) => void }) {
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
      done?.(state)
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
