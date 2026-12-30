import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FolderOpen, LoaderCircle, X } from 'lucide-react'
import type { ProjectKind } from '@core/projects'
import type { Entry } from '@core/types'
import { Icon } from '../ui/Icon'
import { useT } from '../preferences/i18n'
import { PluginIcon, tintOf } from '../plugins/look'
import { InstallOffer, OfferIcon, offerTint, usePluginOffers } from '../plugins/Offers'
import { usePlugins } from '../plugins/store'
import { openProjectPath } from '../ui/ops'
import { refreshProjects, useProjects } from './store'
import './projects.css'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')
const keyOf = (kind: ProjectKind) => kind.plugin + '/' + kind.kind

/** What kind of project, its name and where it goes. What is there already can be opened from here as well. */
export function NewProject({ onRoot, pick, close }: { onRoot: (entry: Entry) => void; /** Chooses a folder that is there. */ pick: () => void; close: () => void }) {
  const tr = useT(), dialog = useRef<HTMLDialogElement>(null), field = useRef<HTMLInputElement>(null), kinds = useProjects((s) => s.kinds), plugins = usePlugins((s) => s.list)
  const makes = kinds.filter((k) => k.create && k.suffix), offers = usePluginOffers().filter((o) => o.project && !o.installed)
  const [key, choose] = useState<string>(), kind = kinds.find((k) => keyOf(k) === key), offer = offers.find((o) => 'offer:' + o.id === key)
  const [name, setName] = useState(''), [place, setPlace] = useState(''), [busy, setBusy] = useState(false), [error, fail] = useState('')
  useEffect(() => { dialog.current!.showModal(); field.current?.focus(); void refreshProjects().catch(() => {}); void window.desktop.projects.place().then(setPlace, () => {}) }, [])
  const work = async (find: () => Promise<string | null>) => {
    setBusy(true)
    fail('')
    try {
      const path = await find()
      if (!path) return
      await refreshProjects()
      if (await openProjectPath(path, onRoot)) close()
    } catch (e) { fail(message(e)) } finally { setBusy(false) }
  }
  const slash = place.includes('\\') ? '\\' : '/', extensions = kind?.files.flatMap((g) => /^\*\.([^*?.]+)$/.exec(g)?.[1] ?? []) ?? []
  const card = (id: string | undefined, icon: React.ReactNode, title: string, text: string, style?: React.CSSProperties) =>
    <label key={id ?? ''} style={style}><input type="radio" name="project-kind" checked={key === id} onChange={() => { choose(id); fail('') }} />{icon}<b>{title}</b><small>{text}</small></label>
  return createPortal(<dialog ref={dialog} className="wb-dialog new-project" aria-label={tr('新建项目')} onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); if (!busy) close() }}>
    <header className="wb-heading"><strong>{tr('新建项目')}</strong><button type="button" disabled={busy} onClick={close} aria-label={tr('关闭')}><X size={16} /></button></header>
    <form onSubmit={(e) => { e.preventDefault(); if (!busy && name.trim() && place) void work(() => window.desktop.projects.create(place, name.trim(), key)) }}>
      {!!(makes.length || offers.length) && <fieldset className="project-kinds" disabled={busy}>
        {card(undefined, <Icon name="map" size={22} />, tr('画布'), tr('图片、视频和文档，铺在无限画布上'))}
        {makes.map((k) => { const plugin = plugins.find((p) => p.key === k.key); return card(keyOf(k), plugin && <PluginIcon plugin={plugin} />, k.title, tr('由插件打开'), plugin && tintOf(plugin)) })}
        {offers.map((o) => card('offer:' + o.id, <OfferIcon />, tr(o.project!), tr('先安装插件'), offerTint(o)))}
      </fieldset>}
      {offer ? <><p className="project-offer">{tr(offer.about)}</p><InstallOffer offer={offer} done={() => void refreshProjects().then(() => { const made = useProjects.getState().kinds.find((k) => k.plugin === offer.id); choose(made && keyOf(made)) })} /></> : <>
      <label>{tr('名称')}<input ref={field} autoFocus value={name} maxLength={80} disabled={busy} placeholder={tr(kind ? '例如：拍摄排期' : '例如：海岛日记')} onChange={(e) => setName(e.target.value)} /></label>
      <div className="project-place"><span>{tr('位置')}</span><code title={place}>{place && place + slash + (name.trim() || '…')}</code>
        <button type="button" disabled={busy} onClick={() => void window.desktop.plugins.pickPlace().then((path) => { if (path) setPlace(path) }, (e) => fail(message(e)))}>{tr('更改位置')}</button></div>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={() => { if (kind) void work(async () => { const file = await window.desktop.projects.pickFile(kind.title, extensions); return file && window.desktop.projects.adopt(file, key!) }); else { close(); pick() } }}>
          <FolderOpen size={15} />{kind ? tr('打开已有的 {ext} 文件').replace('{ext}', extensions.map((e) => '.' + e).join(' ')) : tr('打开已有文件夹')}</button>
        <button type="submit" className="primary" disabled={busy || !name.trim() || !place}>{busy ? <LoaderCircle size={15} className="step-spin" /> : tr('新建并打开')}</button>
      </footer></>}
    </form>
  </dialog>, document.querySelector('.wb') ?? document.body)
}
