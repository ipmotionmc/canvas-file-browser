import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { create } from 'zustand'
import { Download, LoaderCircle, Puzzle, TriangleAlert, X } from 'lucide-react'
import { matchesName, permissionPoints, type PluginOffer, type PluginPoint, type PluginProgress } from '@core/plugins'
import type { Entry } from '@core/types'
import { sizeText } from '@core/updates'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { UpdateProgress } from '../preferences/UpdateProgress'
import '../preferences/settings.css'
import { native } from '../sources/runtime'
import { Drawing } from './Art'
import { shipped } from './look'
import { PointRow, pointNames } from './Permissions'
import './apps.css'
import '../projects/projects.css'
import { refreshPlugins, showPlugins, usePlugins } from './store'

const useOffers = create<{ list: PluginOffer[]; /** The lists were asked for since this window opened. */ checked: boolean }>(() => ({ list: [], checked: false }))
const readOffers = async () => { if (native) useOffers.setState({ list: await window.desktop.plugins.offers() }) }
/**
 * Plugins that can be installed from here. Current while something shows them.
 * @param ask looks at the server now, instead of waiting for the next time the client does
 */
export function usePluginOffers(ask = true) {
  useEffect(() => {
    if (!native) return
    const follow = window.desktop.plugins.onOffers(() => void readOffers().catch(() => {}))
    if (!ask) { void readOffers().catch(() => {}); return follow }
    // Somebody wants to install one now, so the list should not be hours old, or missing.
    void readOffers().then(() => window.desktop.plugins.checkOffers()).then(readOffers).catch(() => {}).finally(() => useOffers.setState({ checked: true }))
    return follow
  }, [])
  const list = useOffers((s) => s.list), locale = usePreferences((s) => s.locale)
  // Ones that came after this version of the application bring their own words.
  return useMemo(() => list.map((o) => ({ ...o, ...(locale !== 'zh-CN' && o.words?.[locale]) })), [list, locale])
}
export const offerTint = (offer: Pick<PluginOffer, 'color'>) => ({ '--tint': offer.color }) as CSSProperties
export function OfferIcon({ offer }: { offer: Pick<PluginOffer, 'id' | 'icon' | 'official'> }) {
  const Mark = offer.official && shipped[offer.id]?.icon || Puzzle
  return offer.icon ? <img className="plugin-glyph" src={'data:image/svg+xml,' + encodeURIComponent(offer.icon)} alt="" draggable={false} /> : <Mark />
}
const why = { offline: '暂时连不上，请检查网络后再试', update: '需要更新唐伯虎后才能安装', platform: '还不支持这台电脑的系统' } as const
/** What to say while no bytes arrive, or no more of them. */
const going = { waiting: '正在连接…', downloading: '正在下载', still: '网络没有响应，正在等待', retrying: '连接中断，正在重新连接', unpacking: '下载完成，正在检查和解压' } as const
/** How far a plugin is on its way here. */
export const Arriving = ({ progress }: { progress: PluginProgress }) => <UpdateProgress state={progress} note={going[progress.state]} />

/** All that it will be able to do, and only then the button. For a new version, what it wants in addition. */
export function InstallOffer({ offer, done, cancel }: { offer: PluginOffer; done?: () => void; cancel?: () => void }) {
  const tr = useT(), checked = useOffers((s) => s.checked), [error, fail] = useState(''), { asks } = offer, permissions = asks?.permissions ?? offer.permissions ?? [], opens = asks?.opens ?? offer.opens ?? [], adds = asks?.extends ?? offer.extends ?? []
  if (offer.unavailable === 'offline' && !checked) return <p role="status">{tr('正在读取…')}</p>
  if (offer.unavailable) return <p role="status">{tr(offer.pending && offer.unavailable === 'offline' ? '你之前用过它，连上网络后会自动装好' : why[offer.unavailable])}</p>
  const points = (Object.keys(permissionPoints) as PluginPoint[]).filter((p) => p === 'files' ? opens.length : p === 'extends' ? adds.length : permissions.includes(p as never)), failed = error || offer.problem
  const install = async () => {
    fail('')
    try {
      await window.desktop.plugins.installOffer(offer.id, { version: offer.version!, permissions: offer.permissions!, opens: offer.opens!, extends: offer.extends })
      await refreshPlugins()
      done?.()
    } catch (e) { fail((e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, '')) }
  }
  if (offer.progress) return <Arriving progress={offer.progress} />
  return <div className="offer-consent">
    <h3>{tr(asks ? '新版本还需要这些权限' : '它会获得这些权限')}</h3>
    <ul className="plugin-permissions">{points.map((point) => <PointRow key={point} point={point} text={point === 'files' ? tr('查看和修改项目里的这些文件') + '：' + opens.join('、') : point === 'extends' ? pointNames(adds, tr) : undefined} />)}</ul>
    {failed && <p role="alert">{failed}</p>}
    <footer>{cancel && <button type="button" onClick={cancel}>{tr('取消')}</button>}
      <button type="button" className="primary" onClick={() => void install()}><Download />{tr(failed ? '重试' : asks ? '同意并更新' : '安装') + ' · ' + sizeText(offer.size ?? 0)}</button></footer>
  </div>
}

/** Among the plugins that are here, as cards like theirs. */
export function OfferCards({ offers }: { offers: PluginOffer[] }) {
  const tr = useT(), asked = usePlugins((s) => s.offer), [open, show] = useState(asked), card = useRef<HTMLLIElement>(null)
  useEffect(() => { show(asked) }, [asked])
  const there = offers.some((o) => o.id === asked)
  useEffect(() => { if (there) card.current?.scrollIntoView({ block: 'center' }) }, [asked, there])
  return offers.map((offer) => { const asking = open === offer.id && !offer.progress; return <li key={offer.id} ref={offer.id === asked ? card : undefined} className="plugin-card plugin-offer" style={offerTint(offer)}>
    {!asking && <div className="plugin-art" aria-hidden>{offer.official && shipped[offer.id] ? <Drawing id={offer.id} /> : <OfferIcon offer={offer} />}</div>}
    <div className="plugin-card-body">
      <div className="plugin-card-head"><span className="plugin-mark"><OfferIcon offer={offer} /></span><strong>{tr(offer.name)}</strong><small>{offer.asks?.version}</small>
        {!asking && !offer.unavailable && !offer.progress && <button type="button" onClick={() => show(offer.id)}>{tr(offer.asks ? '更新' : '安装')}</button>}</div>
      <p>{tr(offer.about)}</p>
      {!asking && !offer.progress && !offer.unavailable && offer.problem && <p className="plugin-alert"><TriangleAlert />{offer.problem}</p>}
      {(asking || offer.unavailable || offer.progress) && <InstallOffer offer={offer} cancel={() => show(undefined)} done={() => show(undefined)} />}
    </div></li> })
}

const quiet = 'plugin-hints-off'
const silenced = (): string[] => { try { return JSON.parse(localStorage.getItem(quiet) ?? '[]') } catch { return [] } }
/** Where a file or folder is shown the ordinary way: one of our plugins could open it. */
export function PluginHint({ entry, canvas }: { entry: Entry; /** The canvas has tools where it would be. */ canvas: boolean }) {
  const tr = useT(), [off, turnOff] = useState(silenced), folder = entry.kind === 'dir'
  const offer = usePluginOffers(false).find((o) => o.official && !o.installed && !off.includes(o.id) && o.opens?.some((p) => p.endsWith('/') === folder && matchesName(folder ? p.slice(0, -1) : p, entry.name)))
  if (!offer) return null
  const hide = () => { const next = [...off, offer.id]; turnOff(next); try { localStorage.setItem(quiet, JSON.stringify(next)) } catch { /* For this time only. */ } }
  const busy = offer.progress
  return <div className="plugin-hint" data-canvas={canvas || undefined} role="status" style={offerTint(offer)}>{busy ? <LoaderCircle className="step-spin" /> : <OfferIcon offer={offer} />}
    <span>{tr(busy ? '正在安装「{name}」' : folder ? '「{name}」可以打开这个文件夹' : '「{name}」可以打开这个文件').replace('{name}', tr(offer.name))}{busy && ' ' + busy.progress + '%'}</span>
    {!busy && <button type="button" className="primary" onClick={() => showPlugins(undefined, offer.id)}>{tr('安装')}</button>}
    {!busy && <button type="button" title={tr('不再提示')} aria-label={tr('不再提示')} onClick={hide}><X /></button>}</div>
}
