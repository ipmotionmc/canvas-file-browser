import { useEffect, useRef, useState } from 'react'
import { Hammer, LoaderCircle, Puzzle, ShieldCheck, TriangleAlert, X } from 'lucide-react'
import { permissionLabels, type PluginInfo } from '@core/plugins'
import { useT } from '../preferences/i18n'
import { useAgent } from '../agent/store'
import { newModel } from '../agent/store'
import { useUi, workspaceReference } from '../ui/store'
import { engine } from '../App'
import { refreshPlugins, usePlugins } from './store'
import './plugins.css'

const scopes = { builtin: '内置', user: '个人', project: '当前项目' } as const
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')

/** What a plugin opens, in words a person can check. */
function opens(plugin: PluginInfo) {
  const offers = plugin.manifest?.presets?.length ? ['为「' + [...new Set(plugin.manifest.presets.map((p) => p.for === 'table' ? '多维表格' : p.for))].join('、') + '」提供预设'] : []
  return [...plugin.manifest?.views.flatMap((v) => [...(v.files ?? []), ...(v.folders ?? []).map((g) => g + ' 文件夹'), ...(v.folderWith ? ['含 ' + v.folderWith + ' 的文件夹'] : [])]) ?? [], ...offers].join('、')
}

export function PluginCenter() {
  const tr = useT()
  const open = usePlugins((s) => s.center), list = usePlugins((s) => s.list)
  return open ? <Center tr={tr} list={list} close={() => usePlugins.setState({ center: false })} /> : null
}
function Center({ tr, list, close }: { tr: (text: string) => string; list: PluginInfo[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [asking, ask] = useState<string>()
  const [error, fail] = useState('')
  useEffect(() => {
    dialog.current!.showModal()
    void refreshPlugins().catch((e) => fail(message(e)))
    const el = dialog.current!
    return () => el.close()
  }, [])
  const enable = async (plugin: PluginInfo, on: boolean) => {
    fail('')
    try {
      usePlugins.setState({ list: await window.desktop.plugins.enable(plugin.key, on, plugin.permissions) })
      ask(undefined)
      void engine?.refreshLoaded()
    } catch (e) { fail(message(e)) }
  }
  const resume = (plugin: PluginInfo) => {
    const session = useAgent.getState().sessions.filter((s) => s.cwd === plugin.dir).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (session) { useAgent.getState().select(session.id); useAgent.getState().setView('split'); return close() }
    void start(plugin.dir, '').then(close, (e) => fail(message(e)))
  }
  return <dialog ref={dialog} className="plugin-center" aria-labelledby="plugin-title" onCancel={close} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
    <div className="plugin-center-body">
      <header><h2 id="plugin-title">{tr('插件')}</h2><button type="button" className="plugin-icon" aria-label={tr('关闭')} onClick={close}><X /></button></header>
      <p>{tr('插件让特殊的文件和文件夹有自己的查看和编辑方式。')}</p>
      <Build tr={tr} done={close} />
      {error && <p role="alert" className="plugin-alert">{error}</p>}
      <ul>{list.map((plugin) => {
        const on = plugin.state === 'on', open = asking === plugin.key
        return <li key={plugin.key} data-state={plugin.state}>
          <Puzzle aria-hidden />
          <div>
            <strong>{plugin.manifest?.name ?? plugin.id}</strong><small>{tr(scopes[plugin.scope])}{plugin.manifest && ' · ' + plugin.manifest.version}{plugin.dev && ' · ' + tr('开发中')}</small>
            {plugin.manifest?.description && <p>{plugin.manifest.description}</p>}
            {opens(plugin) && <p className="plugin-dim">{tr('打开')} {opens(plugin)}</p>}
            {plugin.state === 'changed' && <p className="plugin-alert"><TriangleAlert />{tr('内容或权限已变化，需要重新确认才能运行。')}</p>}
            {plugin.problems.map((text) => <p key={text} className="plugin-alert"><TriangleAlert />{text}</p>)}
            {open && <div className="plugin-consent">
              <p><ShieldCheck />{plugin.permissions.length ? tr('启用后，这个插件可以：') : tr('这个插件只能查看和修改用它打开的文件，不能访问网络和其他文件。')}</p>
              {!!plugin.permissions.length && <ul>{plugin.permissions.map((p) => <li key={p} data-strong={p === 'process' || undefined}>{tr(permissionLabels[p])}</li>)}</ul>}
              <p>{tr('只启用来源可信的插件。内容变化后会再次询问。')}</p>
              <button type="button" onClick={() => ask(undefined)}>{tr('取消')}</button>
              <button type="button" className="primary" onClick={() => void enable(plugin, true)}>{tr('启用')}</button>
            </div>}
          </div>
          <div className="plugin-actions">
            {plugin.dev && <button type="button" onClick={() => resume(plugin)}><Hammer />{tr('继续开发')}</button>}
            {plugin.state !== 'invalid' && !open && <button type="button" role="switch" aria-checked={on} aria-label={tr('启用') + ' ' + (plugin.manifest?.name ?? plugin.id)} className="plugin-switch"
              onClick={() => on ? void enable(plugin, false) : plugin.scope === 'builtin' ? void enable(plugin, true) : ask(plugin.key)}><i /></button>}
          </div>
        </li>
      })}</ul>
    </div>
  </dialog>
}

/** The conversation works inside the plugin's folder, so the agent can only write there. */
async function start(dir: string, text: string) {
  const agent = useAgent.getState()
  const session = await window.desktop.agent.create(agent.provider, dir, newModel(agent, agent.provider))
  agent.upsert(session)
  agent.select(session.id)
  agent.setView('split')
  if (text) agent.upsert(await window.desktop.agent.send({ sessionId: session.id, text, references: [] }))
}
function Build({ tr, done }: { tr: (text: string) => string; done: () => void }) {
  const root = useUi((s) => s.root), selected = useUi(workspaceReference)
  const [name, setName] = useState(''), [wish, setWish] = useState(''), [sample, useSample] = useState(true)
  const [busy, setBusy] = useState(false), [error, fail] = useState('')
  const path = root && selected && selected.path !== root.path ? selected.path.slice(root.path.length + 1).replaceAll('\\', '/') : ''
  const submit = async () => {
    setBusy(true)
    fail('')
    try {
      const word = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30)
      const id = (/^[a-z]/.test(word) && word.length > 1 ? word : 'plugin') + '-' + crypto.randomUUID().slice(0, 4)
      const { dir } = await window.desktop.plugins.develop(name.trim(), id)
      await start(dir, [`开发插件「${name.trim()}」：${wish.trim()}`, path && sample ? `样例：${path}（相对项目根目录）` : ''].filter(Boolean).join('\n\n'))
      done()
    } catch (e) { fail(message(e)) } finally { setBusy(false) }
  }
  return <form className="plugin-build" onSubmit={(e) => { e.preventDefault(); if (!busy && name.trim() && wish.trim() && root) void submit() }}>
    <strong><Hammer />{tr('让 Agent 写一个')}</strong>
    <input value={name} maxLength={40} placeholder={tr('名称，例如：分镜看板')} aria-label={tr('插件名称')} onChange={(e) => setName(e.target.value)} />
    <textarea value={wish} rows={3} maxLength={4000} placeholder={tr('它打开什么文件或文件夹，怎样显示，能做哪些修改')} aria-label={tr('插件要求')} onChange={(e) => setWish(e.target.value)} />
    <footer>
      {path && <label><input type="checkbox" checked={sample} onChange={(e) => useSample(e.target.checked)} />{tr('用选中的内容作样例')} · {path.split('/').at(-1)}</label>}
      <button type="submit" className="primary" disabled={busy || !name.trim() || !wish.trim() || !root}>{busy ? <LoaderCircle className="step-spin" /> : tr('开始构建')}</button>
    </footer>
    {error && <p role="alert" className="plugin-alert">{error}</p>}
  </form>
}
