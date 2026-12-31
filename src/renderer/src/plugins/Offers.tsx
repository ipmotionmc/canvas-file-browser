import { useEffect, useState, type CSSProperties } from 'react'
import { create } from 'zustand'
import { Download, LoaderCircle, Puzzle } from 'lucide-react'
import { permissionPoints, type PluginOffer, type PluginPoint } from '@core/plugins'
import { useT } from '../preferences/i18n'
import { native } from '../sources/runtime'
import { PointRow } from './Permissions'
import './apps.css'
import '../projects/projects.css'
import { refreshPlugins } from './store'

const useOffers = create<{ list: PluginOffer[]; /** The lists were asked for since this window opened. */ checked: boolean }>(() => ({ list: [], checked: false }))
const readOffers = async () => { if (native) useOffers.setState({ list: await window.desktop.plugins.offers() }) }
/** Plugins that can be installed from here. Current while something shows them. */
export function usePluginOffers() {
  useEffect(() => {
    if (!native) return
    // Somebody wants to install one now, so the list should not be hours old, or missing.
    void readOffers().then(() => window.desktop.plugins.checkOffers()).then(readOffers).catch(() => {}).finally(() => useOffers.setState({ checked: true }))
    return window.desktop.plugins.onOffers(() => void readOffers().catch(() => {}))
  }, [])
  return useOffers((s) => s.list)
}
const offerTint = (offer: PluginOffer) => ({ '--tint': offer.color }) as CSSProperties
const Icon = ({ offer }: { offer: PluginOffer }) => offer.icon ? <img className="plugin-glyph" src={'data:image/svg+xml,' + encodeURIComponent(offer.icon)} alt="" draggable={false} /> : <Puzzle />
const why = { offline: '暂时连不上，请检查网络后再试', update: '需要更新唐伯虎后才能安装', platform: '还不支持这台电脑的系统' } as const
const size = (bytes = 0) => bytes < 1e6 ? Math.ceil(bytes / 1000) + ' KB' : (bytes / 1e6).toFixed(bytes < 10e6 ? 1 : 0) + ' MB'

/** All that it will be able to do, and only then the button. For a new version, what it wants in addition. */
function InstallOffer({ offer, done, cancel }: { offer: PluginOffer; done?: () => void; cancel?: () => void }) {
  const tr = useT(), checked = useOffers((s) => s.checked), [error, fail] = useState(''), { asks } = offer, permissions = asks?.permissions ?? offer.permissions ?? [], opens = asks?.opens ?? offer.opens ?? []
  if (offer.unavailable === 'offline' && !checked) return <p role="status">{tr('正在读取…')}</p>
  if (offer.unavailable) return <p role="status">{tr(why[offer.unavailable])}</p>
  const points = (Object.keys(permissionPoints) as PluginPoint[]).filter((p) => p === 'files' ? opens.length : permissions.includes(p as never)), busy = offer.progress !== undefined
  const install = async () => {
    fail('')
    try {
      await window.desktop.plugins.installOffer(offer.id, { version: offer.version!, permissions: offer.permissions!, opens: offer.opens! })
      await refreshPlugins()
      done?.()
    } catch (e) { fail((e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, '')) }
  }
  return <div className="offer-consent">
    <h3>{tr(asks ? '新版本还需要这些权限' : '它会获得这些权限')}</h3>
    <ul className="plugin-permissions">{points.map((point) => <PointRow key={point} point={point} text={point === 'files' ? tr('查看和修改项目里的这些文件') + '：' + opens.join('、') : undefined} />)}</ul>
    {(error || offer.problem) && <p role="alert">{error || offer.problem}</p>}
    <footer>{cancel && !busy && <button type="button" onClick={cancel}>{tr('取消')}</button>}
      <button type="button" className="primary" disabled={busy} onClick={() => void install()}>{busy ? <><LoaderCircle className="step-spin" />{offer.progress + '%'}</> : <><Download />{tr(asks ? '同意并更新' : '安装') + ' · ' + size(offer.size)}</>}</button></footer>
  </div>
}

/** Among the plugins that are here, as cards like theirs. */
export function OfferCards() {
  const tr = useT(), offers = usePluginOffers().filter((o) => !o.installed || o.asks), [open, show] = useState<string>()
  return offers.map((offer) => <li key={offer.id} className="plugin-card plugin-offer" style={offerTint(offer)}>
    {open !== offer.id && <div className="plugin-art" aria-hidden><Icon offer={offer} /></div>}
    <div className="plugin-card-body">
      <div className="plugin-card-head"><span className="plugin-mark"><Icon offer={offer} /></span><strong>{tr(offer.name)}</strong><small>{offer.asks?.version}</small>
        {open !== offer.id && !offer.unavailable && <button type="button" onClick={() => show(offer.id)}>{tr(offer.asks ? '更新' : '安装')}</button>}</div>
      <p>{tr(offer.about)}</p>
      {(open === offer.id || offer.unavailable || offer.progress !== undefined) && <InstallOffer offer={offer} cancel={() => show(undefined)} done={() => show(undefined)} />}
    </div></li>)
}
