import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, Link, LoaderCircle, RefreshCw, Trash2 } from 'lucide-react'
import { sizeText, type Work, type WorkList } from '@core/works'
import { useBohu, browserLogin } from '../account/store'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { confirmed } from '../ui/confirm'
import { openWork, plainError } from './share'
import './works.css'

/** Settings: what this account has published, and the space it takes. */
export function WorksPanel() {
  const t = useT(), locale = usePreferences(s => s.locale)
  const signedIn = useBohu(s => s.status?.signedIn)
  const [list, setList] = useState<WorkList>()
  const [failed, setFailed] = useState('')
  const [busy, setBusy] = useState('')
  // Said here: the notices of the workbench lie behind the settings.
  const [said, say] = useState<{ text: string; bad?: boolean }>()
  const load = useCallback(() => window.desktop.works.list().then(next => { setList(next); setFailed('') }, error => setFailed(plainError(error))), [])
  useEffect(() => {
    if (!signedIn) return setList(undefined)
    void load()
    return window.desktop.works.onChange(load)
  }, [signedIn, load])

  async function copy(work: Work) {
    try { await window.desktop.copyText(work.url); say({ text: `「${work.title}」` + t('链接已复制') }) }
    catch (error) { say({ text: t(plainError(error)), bad: true }) }
  }
  async function update(work: Work) {
    setBusy(work.id); say(undefined)
    try { await window.desktop.works.update(work.id); say({ text: `「${work.title}」` + t('已更新，链接不变') }) }
    catch (error) { say({ text: t(plainError(error)), bad: true }) } finally { setBusy('') }
  }
  async function remove(work: Work) {
    if (!await confirmed({ title: t('删除作品') + `「${work.title}」？`, detail: t('链接会立即失效，不能恢复。你电脑上的文件不受影响。'), action: t('删除') })) return
    setBusy(work.id); say(undefined)
    try { await window.desktop.works.remove(work.id) }
    catch (error) { say({ text: t(plainError(error)), bad: true }) } finally { setBusy(''); void load() }
  }

  const intro = <p>{t('在文件或文件夹的右键菜单里选「分享链接」就能发布。拿到链接的人不用装客户端，用浏览器就能打开。再次分享同一个文件，链接不变，内容更新。')}</p>
  if (signedIn === false) return <div className="works">{intro}<button className="works-login" onClick={() => void browserLogin()}>{t('登录唐伯虎账号')}</button></div>
  if (failed && !list) return <div className="works">{intro}<p role="alert">{t(failed)}</p><button className="works-login" onClick={() => void load()}>{t('重试')}</button></div>
  if (!list) return <div className="works" aria-busy>{intro}<LoaderCircle className="works-spin" /></div>
  const { works, usage } = list, share = Math.min(1, usage.limit ? usage.used / usage.limit : 1)
  return (
    <div className="works">
      <div className="works-usage" data-full={share > .9 || undefined}>
        <span>{t('云盘空间')} · {t('已用')} <b>{sizeText(usage.used)}</b> / {sizeText(usage.limit)}</span>
        <small>{t('单个文件最大')} {sizeText(usage.fileLimit)}</small>
        <progress max={1} value={share} aria-label={t('云盘空间')} />
      </div>
      {said ? <p className="works-said" role={said.bad ? 'alert' : 'status'}>{said.text}</p> : intro}
      {works.length > 0 && <ul>
        {works.map(work => (
          <li key={work.id}>
            <div>
              <strong title={work.title}>{work.title}</strong>
              {work.disabled ? <small data-warn>{t('已停用')} · {work.disabled}</small>
                : <small>{sizeText(work.bytes)} · {new Date(work.updatedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}{work.version > 1 && ' · ' + t('更新过 {n} 次').replace('{n}', String(work.version - 1))}{work.gone && <> · {t('原文件已不在')}</>}</small>}
            </div>
            {busy === work.id ? <LoaderCircle className="works-spin" /> : <>
              {!work.disabled && <>
                <button aria-label={t('复制链接') + ' ' + work.title} title={t('复制链接')} onClick={() => void copy(work)}><Link /></button>
                <button aria-label={t('在浏览器中打开') + ' ' + work.title} title={t('在浏览器中打开')} onClick={() => openWork(work)}><ExternalLink /></button>
                <button aria-label={t('更新') + ' ' + work.title} disabled={!!busy || !work.path || work.gone} title={!work.path ? t('不是在这台电脑上发布的') : work.gone ? t('原文件已不在') : t('用现在的文件更新')} onClick={() => void update(work)}><RefreshCw /></button>
              </>}
              <button aria-label={t('删除') + ' ' + work.title} disabled={!!busy} title={t('删除')} onClick={() => void remove(work)}><Trash2 /></button>
            </>}
          </li>
        ))}
      </ul>}
      {!works.length && <p className="works-none">{t('还没有发布过作品')}</p>}
    </div>
  )
}
