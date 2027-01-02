import { useEffect, useState } from 'react'
import { Download, FlaskConical, Hammer, PencilLine, Puzzle } from 'lucide-react'
import type { ExtensionState, PluginInfo, WritablePoint } from '@core/plugins'
import type { Entry } from '@core/types'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { native } from '../sources/runtime'
import { installExtension } from './InstallExtension'
import { PluginIcon, tintOf } from './look'
import { OfferIcon, offerTint, usePluginOffers } from './Offers'
import { offerPlugin, openSource, pluginName, showApp, usePlugins } from './store'

const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^.*?Error: /, '')
const why = (e: ExtensionState, tr: (text: string) => string) => e.state === 'on' ? '' : e.state === 'missing' ? tr('需要安装「{name}」').replace('{name}', tr(e.to.name)) : e.state === 'off' ? tr('需要启用「{name}」').replace('{name}', tr(e.to.name)) : e.problem ?? ''

/** Which plugins add something to this one, and what it adds to others. Nothing when there is neither. */
export function Extensions({ plugin, select, onRoot }: { plugin: PluginInfo; select: (key: string) => void; onRoot: (entry: Entry) => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), list = usePlugins((s) => s.list), [all, setAll] = useState<ExtensionState[]>([]), [error, fail] = useState('')
  // The list changes with every plugin that comes, goes or is switched.
  useEffect(() => { let over = false; void window.desktop.plugins.extensions(plugin.key).then((found) => { if (!over) setAll(found) }, () => {}); return () => { over = true } }, [plugin.key, list])
  const [points, setPoints] = useState<WritablePoint[]>([])
  useEffect(() => { let over = false; if (native) void window.desktop.plugins.writable().then((found) => { if (!over) setPoints(found.filter((p) => p.plugin === plugin.key)) }, () => {}); return () => { over = true } }, [plugin.key, list])
  const act = (work: Promise<unknown>) => { fail(''); void work.catch((e) => fail(words(e))) }
  const own = all.filter((e) => e.plugin === plugin.key), others = new Map<string, ExtensionState[]>()
  for (const e of all) if (e.plugin !== plugin.key) others.set(e.plugin, [...others.get(e.plugin) ?? [], e])
  const offers = usePluginOffers(false).filter((o) => !o.installed && !o.unavailable && o.extends?.some((point) => point.startsWith(plugin.id + '/')))
  const named = (e: ExtensionState) => tr(e.to.point) + (e.title ? '「' + tr(e.title) + '」' : '')
  if (!own.length && !others.size && !offers.length && !points.length) return null
  return <section className="plugin-rights plugin-extensions">
    {!!own.length && <><h2>{tr('它添加的内容')}</h2><ul>{own.map((e) => <li key={e.point + e.id} data-off={e.state !== 'on' || undefined}><Puzzle /><div><strong>{tr(e.to.name)} · {named(e)}</strong>{why(e, tr) && <span role="status">{why(e, tr)}</span>}</div></li>)}</ul></>}
    {!!(others.size || offers.length || points.length) && <><h2>{tr('扩展')}</h2><p>{tr('其他插件给它添加的内容。打开它时一起可用。')}</p><ul>
      {[...others].map(([key, items]) => { const from = list.find((p) => p.key === key), off = items.every((e) => e.state !== 'on'); return <li key={key} data-off={off || undefined} style={from && tintOf(from)}>
        {from ? <span className="plugin-mark"><PluginIcon plugin={from} /></span> : <Puzzle />}
        <div><div className="plugin-named"><button type="button" className="plugin-name" onClick={() => select(key)}>{from ? pluginName(from, locale) : tr(items[0].name)}</button>{from?.scope === 'dev' && <em>{tr('开发中')}</em>}</div><span>{items.map((e) => named(e) + (why(e, tr) && '：' + why(e, tr))).join('、')}</span></div>
        {from?.source && native && <>{items.some((e) => e.state === 'on') && <button type="button" onClick={() => showApp(from.key)}><FlaskConical />{tr('试用')}</button>}<button type="button" onClick={() => act(openSource(from.source!, onRoot))}><PencilLine />{tr('修改')}</button></>}</li> })}
      {offers.map((offer) => <li key={offer.id} style={offerTint(offer)}><span className="plugin-mark"><OfferIcon offer={offer} /></span><div><strong>{tr(offer.name)}</strong><span>{tr(offer.about)}</span></div>
        {offer.progress ? <small>{offer.progress.progress}%</small> : <button type="button" onClick={() => { fail(''); void installExtension(plugin.key, offer.id).catch((e) => fail(words(e))) }}><Download />{tr('安装')}</button>}</li>)}
    </ul></>}
    {points.map((p) => <button key={p.point} type="button" className="plugin-write" onClick={() => offerPlugin({ name: '', wish: '', extends: p.point })}><Hammer />{tr('让 Agent 写一种{title}').replace('{title}', tr(p.title))}</button>)}
    {error && <p role="alert" className="plugin-alert">{error}</p>}
  </section>
}
