import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, FileSearch, FolderPlus } from 'lucide-react'
import type { PluginInfo, PluginLoan } from '@core/plugins'
import type { ProjectItem } from '@core/projects'
import { usePreferences } from '../preferences/store'
import { useT } from '../preferences/i18n'
import { phone } from '../sources/runtime'
import { PluginIcon, tintOf } from './look'
import { pluginName, showPlugins, usePlugins } from './store'
import './share.css'

const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^.*?Error: /, '')
const last = (path: string) => path.split(/[/\\]/).filter(Boolean)
type Choice = Extract<PluginLoan, { state: 'choose' }>

/** A dialog of its own, until one of its buttons ends it. */
export function asked<T>(show: (done: (value: T) => void) => ReactNode) {
  return new Promise<T>((resolve) => {
    const previous = document.activeElement, container = document.createElement('div')
    // Inside the workbench, where its colours apply.
    ;(document.querySelector('.wb') ?? document.body).append(container)
    const root = createRoot(container)
    root.render(show((value) => {
      if (!container.isConnected) return
      container.remove()
      setTimeout(() => root.unmount())
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
      resolve(value)
    }))
  })
}

/** Where the data of a plugin goes that keeps it with another one. */
function Choose({ plugin, id, loan, done }: { plugin: PluginInfo; id: string; loan: Choice; done: (path?: string) => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), dialog = useRef<HTMLDialogElement>(null), [items, setItems] = useState<ProjectItem[]>(), [error, fail] = useState('')
  const lender = usePlugins((s) => s.list.find((p) => p.id === id && p.state === 'on')), name = tr(loan.name), making = loan.kinds.find((k) => k.create && k.suffix)
  useEffect(() => { dialog.current!.showModal(); void window.desktop.projects.list([], []).then((all) => setItems(all.filter((p) => p.plugin === id && p.listed)), () => setItems([])) }, [])
  const from = async (work: Promise<string | null>) => { fail(''); try { const path = await work; if (path) done(path) } catch (error) { fail(words(error)) } }
  return <dialog ref={dialog} className="wb-dialog use-dialog" aria-labelledby="use-title" style={lender && tintOf(lender)} onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); done() }}>
    <div>
      <h3 id="use-title">{tr('「{plugin}」的数据放在哪里？').replace('{plugin}', pluginName(plugin, locale))}</h3>
      <p>{tr('它用「{name}」保存数据，只能读写你选的这个项目。每个使用它的人看到的是同一份。').replace('{name}', name)}</p>
      <ul>
        {making && <li><button type="button" autoFocus onClick={() => void from(window.desktop.projects.create(making.plugin + '/' + making.kind))}><FolderPlus /><span><strong>{tr('新建一个')}</strong><small>{tr('选择名称和位置')}</small></span></button></li>}
        {items?.map((item) => <li key={item.path}><button type="button" title={item.path} onClick={() => done(item.path)}>{lender ? <PluginIcon plugin={lender} /> : <FileSearch />}<span><strong>{last(item.path).at(-1)}</strong><small>{last(item.path).slice(-3, -1).join(' / ')}</small></span></button></li>)}
        {loan.kinds.map((kind) => <li key={kind.kind}><button type="button" onClick={() => void from(window.desktop.projects.adopt(kind.plugin + '/' + kind.kind))}><FileSearch /><span><strong>{tr('打开已有的文件')}</strong><small>{kind.files.join('、')}</small></span></button></li>)}
      </ul>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" onClick={() => done()}>{tr('取消')}</button></footer>
    </div>
  </dialog>
}
/** The other one is not there, or switched off. */
function Missing({ plugin, loan, done }: { plugin: PluginInfo; loan: PluginLoan; done: (go: boolean) => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), dialog = useRef<HTMLDialogElement>(null), off = loan.state === 'off'
  useEffect(() => { dialog.current!.showModal() }, [])
  return <dialog ref={dialog} className="wb-dialog use-dialog" role="alertdialog" aria-labelledby="use-title" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); done(false) }}><div>
    <h3 id="use-title">{tr(off ? '需要先启用「{name}」' : '需要先安装「{name}」').replace('{name}', tr(loan.name))}</h3>
    <p>{tr('「{plugin}」用它保存数据。').replace('{plugin}', pluginName(plugin, locale))}</p>
    <footer><button type="button" onClick={() => done(false)}>{tr('以后再说')}</button><button type="button" className="primary" autoFocus onClick={() => done(true)}>{tr(off ? '去启用' : '去安装')}<ArrowRight /></button></footer>
  </div></dialog>
}

const asking = new Map<string, Promise<unknown>>()
/** What a page gets for `bohu.use`. The user is asked for what is missing, once, however many pages want it. */
export function lend(plugin: PluginInfo, token: string, id: string, { choose }: { choose?: boolean } = {}) {
  const key = plugin.key + ' ' + id, before = asking.get(key)
  const run = (async () => {
    await before?.catch(() => {})
    const get = (project?: string) => window.desktop.plugins.use(token, id, project)
    let loan = await get(choose && !phone ? '' : undefined)
    if (loan.state === 'missing' || loan.state === 'off') {
      const text = (loan.state === 'off' ? '需要先启用「' : '需要先安装「') + loan.name + '」'
      if (!phone && await asked<boolean>((done) => <Missing plugin={plugin} loan={loan} done={done} />)) showPlugins(loan.state === 'off' ? usePlugins.getState().list.find((p) => p.id === id)?.key : undefined, id)
      throw Error(text)
    }
    if (loan.state === 'choose') {
      if (phone) throw Error('请先在电脑上打开它，选好数据放在哪里')
      const wanted = loan, path = await asked<string | undefined>((done) => <Choose plugin={plugin} id={id} loan={wanted} done={done} />)
      if (!path && !choose) throw Error('还没有选择数据放在哪里')
      loan = await get(path)
    }
    if (loan.state !== 'ready') throw Error('「' + loan.name + '」暂时不能使用，请重试')
    return { name: loan.name, ...(loan.project && { project: loan.project }) }
  })()
  asking.set(key, run)
  void run.catch(() => {}).finally(() => { if (asking.get(key) === run) asking.delete(key) })
  return run
}
