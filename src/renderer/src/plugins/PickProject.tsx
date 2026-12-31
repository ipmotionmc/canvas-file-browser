import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import type { ProjectKind } from '@core/plugins'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { kindKey } from '../projects/kinds'
import { ownAction } from './AppLayer'
import { asked } from './asked'
import { PluginIcon, tintOf } from './look'
import { PageNotes, PagePlace } from './PluginLayer'
import { usePlugins } from './store'
import { usePage } from './usePage'
import './share.css'

/** A page of the plugin in which the user says what the new project is about. Where it goes is asked after that. */
function Pick({ kind, done }: { kind: ProjectKind; done: (path: string | null) => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), dialog = useRef<HTMLDialogElement>(null), place = useRef<HTMLDivElement>(null), plugin = usePlugins((s) => s.list.find((p) => p.key === kind.key))!
  const id = 'pick:' + kindKey(kind)
  const page = usePage(place, { id, plugin: kind.key, visible: true, open: () => window.desktop.plugins.openPick(kind.key, kind.kind), ui: async (method, args, page) => {
    if (method !== 'projects.create') return ownAction(id, plugin, page, method, args)
    const path = await window.desktop.projects.create(kindKey(kind), args[0])
    // The page hears the answer before it goes.
    if (path) setTimeout(() => done(path))
    return !!path
  } })
  useEffect(() => { dialog.current!.showModal() }, [])
  const title = kind.locales?.[locale]?.title ?? kind.title
  return <dialog ref={dialog} className="wb-dialog pick-dialog" aria-labelledby="pick-title" style={tintOf(plugin)} onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); done(null) }}>
    <header><span className="plugin-mark"><PluginIcon plugin={plugin} /></span><h3 id="pick-title">{title}</h3><button type="button" aria-label={tr('关闭')} onClick={() => done(null)}><X /></button></header>
    <div className="plugin-app-main"><PageNotes page={page} /><PagePlace place={place} page={page} /></div>
  </dialog>
}
/** Makes a project of a plugin and returns its folder, or null when the user thought better of it. */
export const makeProject = (kind: ProjectKind): Promise<string | null> => kind.pick ? asked((done) => <Pick kind={kind} done={done} />) : window.desktop.projects.create(kindKey(kind))
