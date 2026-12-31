import { useEffect, useRef } from 'react'
import { useT } from '../preferences/i18n'
import { native } from '../sources/runtime'
import { asked } from './asked'
import { InstallOffer, OfferIcon, offerTint, usePluginOffers } from './Offers'
import { usePlugins } from './store'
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
  return offer.installed || asked<boolean>((done) => <Install id={id} done={done} />)
}
