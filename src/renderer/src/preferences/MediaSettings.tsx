import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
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

/** Set while there is something to save: saves it, and says whether that worked. The settings window asks before it goes. */
export type Unsaved = (() => Promise<boolean>) | null

export function MediaPanel({ unsaved }: { unsaved: RefObject<Unsaved> }) {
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
  </div><Wishes unsaved={unsaved} /></>
  return config ? <><KeyEditor initial={config} /><Wishes unsaved={unsaved} /></> : <p>{t(failed ? errors.storage : '正在检测…')}</p>
}

/** What agents are told about how the user likes to generate. It decides what is asked before credits are spent, so it counts only once saved. */
function Wishes({ unsaved }: { unsaved: RefObject<Unsaved> }) {
  const t = useT()
  // Null is the default. Undefined until it is read.
  const [saved, set] = useState<string | null>()
  const [draft, write] = useState<string>()
  const [state, tell] = useState<'saving' | 'saved' | 'restored' | 'failed'>()
  // What restoring the default replaced, for one step back.
  const [replaced, remember] = useState<string>()
  useEffect(() => { void window.desktop.agent.mediaPreferences().then(set).catch(() => tell('failed')) }, [])
  const standard = t(DEFAULT_MEDIA_PREFERENCES), kept = saved ?? standard, text = draft ?? (saved === undefined ? '' : kept)
  const changed = saved !== undefined && text !== kept, busy = state === 'saving'
  const keep = async (next: string | null) => {
    tell('saving')
    try { await window.desktop.agent.setMediaPreferences(next); set(next); write(undefined); tell('saved'); return true }
    catch { tell('failed'); return false }
  }
  const save = () => keep(text === standard ? null : text)
  const restore = async () => { const mine = text; if (await keep(null)) { remember(mine); tell('restored') } }
  useEffect(() => { unsaved.current = changed ? save : null; return () => { unsaved.current = null } })
  const said = state === 'failed' ? '没有保存，请重试' : changed ? '修改还没有保存' : state === 'saved' ? '已保存，下一条消息起生效，不用开新会话' : state === 'restored' ? '已恢复默认，下一条消息起生效' : ''
  return <form className="media-wishes" onSubmit={e => { e.preventDefault(); if (changed && !busy) void save() }}
    onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (changed && !busy) void save() } }}>
    <label htmlFor="media-wishes">{t('生成偏好')}</label>
    <p>{t('Agent 生成前照这段话做，对所有项目和对话生效。不想被问的，删掉那一句；也可以加上自己的习惯。删掉确认积分那句，就会直接扣积分。')}</p>
    <textarea id="media-wishes" rows={10} maxLength={MEDIA_PREFERENCES_MAX} disabled={saved === undefined || busy} value={text}
      placeholder={t('比如：图片默认用 GPT Image 2，横版 16:9；视频每次先问我用哪个模型。')} onChange={e => { write(e.target.value); tell(undefined) }} />
    <div className="media-wishes-foot">
      <span role="status" data-tone={state === 'failed' || changed ? 'warn' : said ? 'ok' : undefined}>{said && t(said)}
        {state === 'restored' && !changed && replaced !== undefined && <button type="button" onClick={() => void keep(replaced)}>{t('撤销')}</button>}</span>
      <button type="button" disabled={busy || saved === undefined || text === standard && !changed} onClick={() => void restore()}>{t('恢复默认')}</button>
      <button type="submit" disabled={busy || !changed} title={window.desktop.platform === 'darwin' ? '⌘S' : 'Ctrl+S'}>{t('保存')}</button>
    </div>
  </form>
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
