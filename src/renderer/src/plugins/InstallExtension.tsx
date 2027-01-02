import { useEffect, useRef } from 'react'
import type { PluginPage } from '@core/plugins'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { translate } from '../preferences/translate'
import { confirmed } from '../ui/confirm'
import { native } from '../sources/runtime'
import { asked } from './asked'
import { InstallOffer, OfferIcon, offerTint, usePluginOffers } from './Offers'
import { enablePlugin, offerPlugin, showPlugins, usePlugins } from './store'
import './share.css'
import './plugins.css'

/** Over the plugin that asks for it, so nobody has to leave what they are doing. */
function Install({ id, done }: { id: string; done: (installed: boolean) => void }) {
  const tr = useT(), dialog = useRef<HTMLDialogElement>(null), offer = usePluginOffers(false).find((o) => o.id === id), installed = useRef(false)
  useEffect(() => { dialog.current!.showModal() }, [])
  installed.current ||= !!offer?.installed
  return <dialog ref={dialog} className="wb-dialog use-dialog" aria-labelledby="extension-title" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); done(installed.current) }}>
    {offer && <div style={offerTint(offer)}>
      <div className="extension-head"><span className="plugin-mark"><OfferIcon offer={offer} /></span><div><h3 id="extension-title">{tr('安装「{name}」').replace('{name}', tr(offer.name))}</h3><p>{tr(offer.about)}</p></div></div>
      <InstallOffer offer={offer} done={() => done(true)} cancel={() => done(false)} />
    </div>}
  </dialog>
}
/** For a page that has an extension point. It can only ask for what is made for one of its points. */
export async function installExtension(plugin: string, id: string) {
  if (!native) throw Error('请在电脑上的唐伯虎里安装')
  const own = usePlugins.getState().list.find((p) => p.key === plugin)?.id, offer = (await window.desktop.plugins.offers()).find((o) => o.id === id && o.extends?.some((point) => point.startsWith(own + '/')))
  if (!offer) throw Error('没有可以安装的插件 ' + id)
  if (offer.installed) {
    const plugin = usePlugins.getState().list.find((p) => p.key === 'user:' + id), tr = (text: string) => translate(usePreferences.getState().locale, text)
    if (!plugin || plugin.state === 'on') return !!plugin
    if (plugin.state !== 'off') { showPlugins(plugin.key); return false }
    if (!await confirmed({ title: tr('启用「{name}」吗？').replace('{name}', tr(offer.name)), detail: tr('它已经安装，现在停用着。'), action: tr('启用'), safe: true })) return false
    await enablePlugin(plugin, true)
    return true
  }
  return asked<boolean>((done) => <Install id={id} done={done} />)
}
/** For a page that has an extension point, when nobody made yet what the user needs. */
export async function writeExtension(page: PluginPage, point: string) {
  if (!native) throw Error('请在电脑上的唐伯虎里操作')
  const own = usePlugins.getState().list.find((p) => p.key === page.key)?.id, name = own + '/' + point
  if (!(await window.desktop.plugins.writable()).some((p) => p.point === name)) throw Error('这个扩展点没有带样板，不能在这里写')
  offerPlugin({ name: '', wish: '', extends: name })
}
