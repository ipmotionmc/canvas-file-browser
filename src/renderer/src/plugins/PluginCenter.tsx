import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, Hammer, LoaderCircle, Search, ShieldCheck, TriangleAlert, X } from 'lucide-react'
import { permissionLabels, type PluginInfo } from '@core/plugins'
import { useT } from '../preferences/i18n'
import { useAgent } from '../agent/store'
import { newModel } from '../agent/store'
import { useUi, workspaceReference } from '../ui/store'
import { engine } from '../App'
import { PluginIcon, tintOf, useLook } from './look'
import { refreshPlugins, usePlugins } from './store'
import '../workbench/skills.css'
import './plugins.css'

const scopes = { builtin: '内置', user: '个人', project: '当前项目' } as const
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')

/** What a plugin opens, in words a person can check. */
function opens(plugin: PluginInfo) {
  // Its own presets are part of it, not something it offers.
  const others = [...new Set(plugin.manifest?.presets?.filter((p) => p.for !== plugin.id).map((p) => p.for === 'table' ? 'CSV 表格' : p.for))]
  const offers = others.length ? ['为「' + others.join('、') + '」提供预设'] : []
  return [...plugin.manifest?.views.flatMap((v) => [...(v.files ?? []), ...(v.folders ?? []).map((g) => g + ' 文件夹'), ...(v.folderWith ? ['含 ' + v.folderWith + ' 的文件夹'] : [])]) ?? [], ...offers]
}

const nameOf = (plugin: PluginInfo) => plugin.manifest?.name ?? plugin.id
type Group = '全部' | '内置' | '我的'

export function PluginCenter() {
  const tr = useT(), list = usePlugins((s) => s.list)
  const [key, select] = useState<string>(), [building, build] = useState(false), [asking, ask] = useState(false)
  const [group, filter] = useState<Group>('全部'), [query, search] = useState(''), [error, fail] = useState('')
  const close = () => usePlugins.setState({ center: false })
  const active = list.find((p) => p.key === key)
  useEffect(() => { void refreshPlugins().catch((e) => fail(message(e))) }, [])
  const back = () => { select(undefined); build(false); ask(false); fail('') }
  const enable = async (plugin: PluginInfo, on: boolean) => {
    fail('')
    try {
      usePlugins.setState({ list: await window.desktop.plugins.enable(plugin.key, on, plugin.permissions) })
      ask(false)
      void engine?.refreshLoaded()
    } catch (e) { fail(message(e)) }
  }
  const update = async (plugin: PluginInfo) => {
    fail('')
    try { usePlugins.setState({ list: await window.desktop.plugins.update(plugin.key, plugin.update!.permissions) }) } catch (e) { fail(message(e)) }
  }
  const resume = (plugin: PluginInfo) => {
    const session = useAgent.getState().sessions.filter((s) => s.cwd === plugin.dir).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (session) { useAgent.getState().select(session.id); useAgent.getState().setView('split'); return close() }
    void start(plugin.dir, '').then(close, (e) => fail(message(e)))
  }
  // What did not come with the application is shown in full before it runs.
  const toggle = (plugin: PluginInfo) => {
    if (plugin.state === 'on') return void enable(plugin, false)
    if (plugin.scope === 'builtin') return void enable(plugin, true)
    select(plugin.key); ask(true)
  }
  const shown = list.filter((p) => (group === '全部' || (p.scope === 'builtin') === (group === '内置')) &&
    [nameOf(p), p.manifest?.description ?? '', ...opens(p)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="skill-page plugin-center" aria-label={tr('插件')} onKeyDown={(e) => { if (e.key === 'Escape' && (active || building)) { e.stopPropagation(); back() } }}>
    <header>
      <button onClick={active || building ? back : close}><ArrowLeft />{active || building ? tr('全部插件') : tr('返回工作区')}</button>
      <span>{tr('插件')}</span>
      <button aria-label={tr('关闭')} onClick={close}><X /></button>
    </header>
    <main>
      {building ? <Build tr={tr} done={close} /> : active ? <Detail plugin={active} asking={asking} ask={ask} error={error} toggle={() => toggle(active)} enable={() => void enable(active, true)} update={() => update(active)} resume={() => resume(active)} /> : <>
        <div className="skill-intro">
          <div><h1>{tr('插件')}</h1><p>{tr('插件让特殊的文件和文件夹有自己的查看和编辑方式。')}</p></div>
          <button className="primary" onClick={() => build(true)}><Hammer />{tr('让 Agent 写一个')}</button>
        </div>
        <div className="skill-filter">
          {(['全部', '内置', '我的'] as const).map((g) => <button key={g} aria-pressed={g === group} onClick={() => filter(g)}>{tr(g)}</button>)}
          <label><Search /><input aria-label={tr('搜索插件')} placeholder={tr('搜索插件')} value={query} onChange={(e) => search(e.target.value)} /></label>
        </div>
        {error && <p role="alert" className="plugin-alert">{error}</p>}
        <ul className="plugin-grid">{shown.map((plugin) => {
          const bad = plugin.state === 'invalid' || plugin.state === 'changed'
          return <li key={plugin.key} className="plugin-card" data-state={plugin.state} style={tintOf(plugin)}>
            <Art plugin={plugin} />
            <div className="plugin-card-body">
              <div className="plugin-card-head"><span className="plugin-mark"><PluginIcon plugin={plugin} /></span>
                <button className="plugin-open" onClick={() => select(plugin.key)}>{nameOf(plugin)}</button>
                <small>{plugin.dev ? tr('开发中') : plugin.scope === 'builtin' ? '' : tr(scopes[plugin.scope])}</small>
                {plugin.state !== 'invalid' && <Switch plugin={plugin} toggle={() => toggle(plugin)} />}</div>
              {bad ? <p className="plugin-alert"><TriangleAlert />{plugin.state === 'changed' ? tr('内容或权限已变化，需要重新确认才能运行。') : plugin.problems[0]}</p> : <p>{plugin.manifest?.description}</p>}
              <Kinds list={opens(plugin)} most={3} />
            </div>
          </li>
        })}</ul>
        {!shown.length && <p>{query ? tr('没有匹配的插件') : tr('还没有自己的插件，点击「让 Agent 写一个」开始。')}</p>}
      </>}
    </main>
  </section>
}

function Switch({ plugin, toggle }: { plugin: PluginInfo; toggle: () => void }) {
  const tr = useT()
  return <button type="button" role="switch" aria-checked={plugin.state === 'on'} aria-label={tr('启用') + ' ' + nameOf(plugin)} className="plugin-switch" onClick={toggle}><i /></button>
}
function Kinds({ list, most = 99 }: { list: string[]; most?: number }) {
  return list.length ? <div className="plugin-kinds">{list.slice(0, most).map((kind) => <span key={kind}>{kind}</span>)}{list.length > most && <span>+{list.length - most}</span>}</div> : null
}

function Detail({ plugin, asking, ask, error, toggle, enable, update, resume }: { plugin: PluginInfo; asking: boolean; ask: (on: boolean) => void; error: string; toggle: () => void; enable: () => void; update: () => Promise<void>; resume: () => void }) {
  const [updating, setUpdating] = useState(false)
  const tr = useT(), kinds = opens(plugin), made = plugin.manifest?.views.flatMap((v) => v.create ?? []) ?? []
  return <article className="plugin-detail" data-state={plugin.state} style={tintOf(plugin)}>
    <Art plugin={plugin} />
    <div className="plugin-title"><span className="plugin-mark"><PluginIcon plugin={plugin} /></span>
      <div><h1>{nameOf(plugin)}</h1><small>{[tr(scopes[plugin.scope]), plugin.manifest?.version, plugin.dev && tr('开发中')].filter(Boolean).join(' · ')}</small></div>
      {plugin.dev && <button onClick={resume}><Hammer />{tr('继续开发')}</button>}
      {plugin.state !== 'invalid' && !asking && <Switch plugin={plugin} toggle={toggle} />}</div>
    {plugin.manifest?.description && <p className="plugin-about">{plugin.manifest.description}</p>}
    {error && <p role="alert" className="plugin-alert">{error}</p>}
    {plugin.state === 'changed' && <p className="plugin-alert"><TriangleAlert />{tr('内容或权限已变化，需要重新确认才能运行。')}</p>}
    {plugin.problems.map((text) => <p key={text} className="plugin-alert"><TriangleAlert />{text}</p>)}
    {plugin.update && <div className="plugin-consent">
      <p>{tr('新版本') + ' ' + plugin.update.version + ' · ' + tr('需要新的权限') + '：' + plugin.update.permissions.map((p) => tr(permissionLabels[p])).join('、')}</p>
      <div><button className="primary" disabled={updating} onClick={() => { setUpdating(true); void update().finally(() => setUpdating(false)) }}>{updating && <LoaderCircle className="step-spin" />}{tr('同意并更新')}</button></div>
    </div>}
    {asking && <div className="plugin-consent">
      <p>{tr('启用后，它会获得下面列出的权限。只启用来源可信的插件，内容变化后会再次询问。')}</p>
      <div><button onClick={() => ask(false)}>{tr('取消')}</button><button className="primary" onClick={enable}>{tr('启用')}</button></div>
    </div>}
    <dl>
      {!!kinds.length && <><dt>{tr('打开')}</dt><dd><Kinds list={kinds} /></dd></>}
      {!!made.length && <><dt>{tr('可以新建')}</dt><dd>{made.join('、')}</dd></>}
      <dt>{tr('权限')}</dt><dd>{plugin.permissions.length ? <ul>{plugin.permissions.map((p) => <li key={p} data-strong={p === 'process' || undefined}><ShieldCheck />{tr(permissionLabels[p])}</li>)}</ul>
        : <ul><li><ShieldCheck />{tr('只能查看和修改用它打开的文件，不能访问网络和其他文件。')}</li></ul>}</dd>
    </dl>
  </article>
}

/** The picture a plugin brings, or a sketch of what it shows. Decoration only. */
function Art({ plugin }: { plugin: PluginInfo }) {
  const kind = plugin.scope === 'builtin' ? plugin.id : '', own = useLook(plugin, 'cover')
  const box = (x: number, y: number, w: number, h: number, c: string, r = 4) => <rect key={[x, y, w].join()} x={x} y={y} width={w} height={h} rx={r} className={c} />
  const draw: Record<string, ReactNode> = {
    cut: <>{box(24, 24, 74, 20, 'x3')}{box(101, 24, 52, 20, 'x2')}{box(156, 24, 80, 20, 'x3')}{box(60, 49, 60, 12, 'x1')}{box(160, 49, 38, 12, 'x1')}{box(24, 66, 212, 14, 'x0')}
      {[...'3586472953846275394685'].map((n, i) => box(29 + i * 9.4, 73 - +n / 1.7, 3, +n * 1.18, 'x2', 1.5))}<path d="M128 14v76" className="line" /><path d="M123 12h10v5l-5 5-5-5z" className="x4" /></>,
    table: <>{box(24, 16, 212, 76, 'paper', 7)}<path d="M24 23a7 7 0 0 1 7-7h198a7 7 0 0 1 7 7v12H24z" className="x1" />{[0, 1, 2].map((r) => <g key={r}>{box(34, 42 + r * 17, 10, 6, 'x2', 3)}{box(56, 40 + r * 17, 22, 11, 'x3', 3)}{box(90, 42 + r * 17, 52 - r * 9, 6, 'x1', 3)}{box(158, 40 + r * 17, 28, 11, r === 1 ? 'x1' : 'x2', 5.5)}{box(200, 42 + r * 17, 24, 6, 'x1', 3)}</g>)}</>,
    subtitles: <>{box(44, 14, 172, 80, 'x3', 8)}<path d="M44 74c26-22 46-26 70-10s44 6 102-22v44a8 8 0 0 1-8 8H52a8 8 0 0 1-8-8z" className="x4" />{box(84, 66, 92, 8, 'words', 4)}{box(100, 79, 60, 6, 'words soft', 3)}</>,
    webpage: <>{box(30, 14, 162, 80, 'paper', 7)}<path d="M30 21a7 7 0 0 1 7-7h148a7 7 0 0 1 7 7v5H30z" className="x1" />{[0, 1, 2].map((i) => <circle key={i} cx={39 + i * 7} cy={20} r={2} className="x3" />)}{box(40, 34, 142, 26, 'x2')}{[0, 1, 2].map((i) => box(40 + i * 49, 66, 44, 20, 'x1'))}{box(186, 32, 40, 66, 'x4', 7)}{box(189, 36, 34, 58, 'paper', 5)}{box(193, 41, 26, 20, 'x2', 3)}{box(193, 65, 26, 5, 'x1', 2)}{box(193, 74, 18, 5, 'x1', 2)}</>,
  }
  return <div className="plugin-art" aria-hidden>{own ? <img src={own.url} alt="" draggable={false} /> : draw[kind] ? <svg viewBox="0 0 260 108">{draw[kind]}</svg> : <PluginIcon plugin={plugin} />}</div>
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
    <h1>{tr('让 Agent 写一个')}</h1>
    <p>{tr('说清楚它打开什么、怎样显示。Agent 会在对话里写好并自己检查，你确认后才会启用。')}</p>
    <label>{tr('名称')}<input autoFocus value={name} maxLength={40} placeholder={tr('例如：分镜看板')} onChange={(e) => setName(e.target.value)} /></label>
    <label>{tr('要求')}<textarea value={wish} rows={7} maxLength={4000} placeholder={tr('它打开什么文件或文件夹，怎样显示，能做哪些修改')} onChange={(e) => setWish(e.target.value)} /></label>
    <footer>
      {path && <label className="plugin-sample"><input type="checkbox" checked={sample} onChange={(e) => useSample(e.target.checked)} />{tr('用选中的内容作样例')} · {path.split('/').at(-1)}</label>}
      <button type="submit" className="primary" disabled={busy || !name.trim() || !wish.trim() || !root}>{busy ? <LoaderCircle className="step-spin" /> : tr('开始构建')}</button>
    </footer>
    {error && <p role="alert" className="plugin-alert">{error}</p>}
  </form>
}
