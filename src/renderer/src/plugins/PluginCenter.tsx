import { useEffect, useState, type ReactNode } from 'react'
import { AppWindow, ArrowLeft, FolderOpen, Hammer, LoaderCircle, Search, ShieldCheck, Trash2, TriangleAlert, X } from 'lucide-react'
import { localized } from '@core/pluginLook'
import { permissionLabels, type PluginInfo } from '@core/plugins'
import type { Entry } from '@core/types'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { native } from '../sources/runtime'
import { AGENT_LABELS } from '@core/agent'
import { useAgent } from '../agent/store'
import { useUi, workspaceReference } from '../ui/store'
import { confirmed } from '../ui/confirm'
import { engine } from '../App'
import { PluginIcon, tintOf, useLook } from './look'
import { Activity } from './Activity'
import { problem as message } from './AppLayer'
import { OfferCards } from './Offers'
import { PermissionCenter, Permissions, scopeNames as scopes } from './Permissions'
import { closeApp, enablePlugin, keepWriting, offerPlugin, openSource, pluginName, refreshPlugins, showApp, startWriting, usePlugins, type Wish } from './store'
import '../workbench/skills.css'
import './plugins.css'

const placeKey = 'plugin-source-place'

/** What a plugin opens, in words a person can check. */
function opens(plugin: PluginInfo) {
  // Its own presets are part of it, not something it offers.
  const others = [...new Set(plugin.manifest?.presets?.filter((p) => p.for !== plugin.id).map((p) => p.for === 'table' ? 'CSV 表格' : p.for))]
  const offers = others.length ? ['为「' + others.join('、') + '」提供预设'] : []
  return [...(plugin.manifest?.app ? ['独立界面'] : []), ...plugin.manifest?.projects?.map((p) => p.title + ' 项目') ?? [], ...plugin.manifest?.views.flatMap((v) => [...(v.files ?? []), ...(v.folders ?? []).map((g) => g + ' 文件夹'), ...(v.folderWith ? ['含 ' + v.folderWith + ' 的文件夹'] : [])]) ?? [], ...offers]
}

const nameOf = (plugin: PluginInfo) => pluginName(plugin, usePreferences.getState().locale)
const aboutOf = (plugin: PluginInfo) => plugin.manifest && localized(plugin.manifest, usePreferences.getState().locale).description
type Group = '全部' | '内置' | '我的'

export function PluginCenter({ onRoot }: { onRoot: (entry: Entry) => void }) {
  const tr = useT(), list = usePlugins((s) => s.list)
  const key = usePlugins((s) => s.detail), building = usePlugins((s) => s.build), points = usePlugins((s) => s.points), [asking, ask] = useState(false)
  const select = (detail?: string) => usePlugins.setState({ detail })
  const [group, filter] = useState<Group>('全部'), [query, search] = useState(''), [error, fail] = useState('')
  const close = () => usePlugins.setState({ center: false })
  const active = list.find((p) => p.key === key)
  useEffect(() => { void refreshPlugins().catch((e) => fail(message(e))) }, [])
  const inside = !!(active || building || points)
  /** From a plugin that was opened in the list of permissions back to that list. */
  const back = () => { usePlugins.setState(active ? { detail: undefined } : { build: undefined, points: false }); ask(false); fail('') }
  const enable = async (plugin: PluginInfo, on: boolean) => {
    fail('')
    try {
      await enablePlugin(plugin, on)
      ask(false)
      void engine?.refreshLoaded()
    } catch (e) { fail(message(e)) }
  }
  const update = async (plugin: PluginInfo) => {
    fail('')
    try { usePlugins.setState({ list: await window.desktop.plugins.update(plugin.key, plugin.update!.permissions) }) } catch (e) { fail(message(e)) }
  }
  const resume = (plugin: PluginInfo) => {
    void (plugin.source ? openSource(plugin.source, onRoot) : keepWriting(plugin)).catch((e) => fail(message(e)))
  }
  /** Whatever is there already, made with whatever tools. */
  const open = async () => {
    const source = await window.desktop.plugins.pickPlace()
    if (!source) return
    try { const key = await window.desktop.plugins.link(source); await refreshPlugins(); showApp(key) } catch (e) { fail(message(e)) }
  }
  const remove = async (plugin: PluginInfo) => {
    if (!await confirmed({ title: tr('把「{name}」移到废纸篓吗？').replace('{name}', nameOf(plugin)), detail: tr('它的数据会另外保留，从同一份源码重新安装时恢复。'), action: tr('移到废纸篓') })) return
    try { closeApp(plugin.key); usePlugins.setState({ list: await window.desktop.plugins.remove(plugin.key), detail: undefined }) } catch (e) { fail(message(e)) }
  }
  // What did not come with the application is shown in full before it runs.
  const toggle = (plugin: PluginInfo) => {
    if (plugin.state === 'on') return void enable(plugin, false)
    if (plugin.scope === 'builtin') return void enable(plugin, true)
    select(plugin.key); ask(true)
  }
  const shown = list.filter((p) => (group === '全部' || (p.scope === 'builtin') === (group === '内置')) &&
    [nameOf(p), aboutOf(p) ?? '', ...opens(p)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="skill-page plugin-center" aria-label={tr('插件')} onKeyDown={(e) => { if (e.key === 'Escape' && inside) { e.stopPropagation(); back() } }}>
    <header>
      <button onClick={inside ? back : close}><ArrowLeft />{tr(!inside ? '返回工作区' : active && points ? '插件权限' : '全部插件')}</button>
      <span>{tr('插件')}</span>
      <button aria-label={tr('关闭')} onClick={close}><X /></button>
    </header>
    <main>
      {building ? <Build key={building.name + building.wish} tr={tr} from={building} done={close} onRoot={onRoot} /> : active ? <Detail plugin={active} asking={asking} ask={ask} error={error} toggle={() => toggle(active)} enable={() => void enable(active, true)} update={() => update(active)} resume={() => resume(active)} remove={() => void remove(active)} unlink={() => { closeApp(active.key); select(undefined); void enable(active, false) }} /> : points ? <PermissionCenter select={select} /> : <>
        <div className="skill-intro">
          <div><h1>{tr('插件')}</h1><p>{tr('插件可以有自己的界面，挂在侧边栏里，也可以让特殊的文件有自己的查看和编辑方式。')}</p></div>
          <div className="plugin-start"><button onClick={() => usePlugins.setState({ points: true })}><ShieldCheck />{tr('权限')}</button>{native && <button onClick={() => void open()}><FolderOpen />{tr('打开源码目录')}</button>}<button className="primary" onClick={() => offerPlugin()}><Hammer />{tr('让 Agent 写一个')}</button></div>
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
                <small>{plugin.scope === 'dev' ? tr('开发版') : plugin.dev ? tr('开发中') : plugin.scope === 'builtin' ? '' : tr(scopes[plugin.scope])}</small>
                {plugin.state !== 'invalid' && <Switch plugin={plugin} toggle={() => toggle(plugin)} />}</div>
              {bad ? <p className="plugin-alert"><TriangleAlert />{plugin.state === 'changed' ? tr('内容或权限已变化，需要重新确认才能运行。') : plugin.problems[0]}</p> : <p>{aboutOf(plugin)}</p>}
              <Kinds list={opens(plugin)} most={3} />
            </div>
          </li>
        })}{group !== '内置' && !query && <OfferCards />}</ul>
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
  const tr = useT()
  return list.length ? <div className="plugin-kinds">{list.slice(0, most).map((kind) => <span key={kind}>{tr(kind)}</span>)}{list.length > most && <span>+{list.length - most}</span>}</div> : null
}

function Detail({ plugin, asking, ask, error, toggle, enable, update, resume, remove, unlink }: { plugin: PluginInfo; asking: boolean; ask: (on: boolean) => void; error: string; toggle: () => void; enable: () => void; update: () => Promise<void>; resume: () => void; remove: () => void; unlink: () => void }) {
  const [updating, setUpdating] = useState(false)
  const tr = useT(), kinds = opens(plugin), made = plugin.manifest?.views.flatMap((v) => v.create ?? []) ?? [], about = aboutOf(plugin), app = !!plugin.manifest?.app
  return <article className="plugin-detail" data-state={plugin.state} style={tintOf(plugin)}>
    <Art plugin={plugin} />
    <div className="plugin-title"><span className="plugin-mark"><PluginIcon plugin={plugin} /></span>
      <div><h1>{nameOf(plugin)}</h1><small>{[tr(scopes[plugin.scope]), plugin.manifest?.version, plugin.dev && plugin.scope !== 'dev' && tr('开发中')].filter(Boolean).join(' · ')}</small></div>
      {app && plugin.state === 'on' && <button className="primary" onClick={() => showApp(plugin.key)}><AppWindow />{tr('打开')}</button>}
      {plugin.dev && <button onClick={resume}><Hammer />{tr('继续开发')}</button>}
      {plugin.state !== 'invalid' && !asking && <Switch plugin={plugin} toggle={toggle} />}</div>
    {about && <p className="plugin-about">{about}</p>}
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
      {plugin.source && <><dt>{tr('源码目录')}</dt><dd className="plugin-path">{plugin.source}</dd></>}
      {!!kinds.length && <><dt>{tr('打开')}</dt><dd><Kinds list={kinds} /></dd></>}
      {!!made.length && <><dt>{tr('可以新建')}</dt><dd>{made.join('、')}</dd></>}
      </dl>
    {plugin.manifest && <section className="plugin-rights"><h2>{tr('权限')}</h2><Permissions plugin={plugin} edit /></section>}
    {plugin.manifest?.projects?.some((p) => p.agent?.tools && p.agent.guide) && native && <AgentGuide key={plugin.key + plugin.content} plugin={plugin} />}
    {(app || plugin.scope !== 'builtin') && <Activity plugin={plugin} />}
    {plugin.scope === 'dev' && <button className="plugin-remove" onClick={unlink}>{tr('从列表移除，保留源码')}</button>}
    {plugin.scope === 'user' && native && <button className="plugin-remove" onClick={remove}><Trash2 />{tr('删除插件')}</button>}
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

function Build({ tr, from, done, onRoot }: { onRoot: (entry: Entry) => void; tr: (text: string) => string; from: Wish; done: () => void }) {
  const root = useUi((s) => s.root), selected = useUi(workspaceReference)
  const [name, setName] = useState(from.name), [wish, setWish] = useState(from.wish), [sample, useSample] = useState(true), [files, open] = useState(false)
  // Source folders are ordinary folders of the user. The last place is offered again.
  const [place, setPlace] = useState(() => { try { return localStorage.getItem(placeKey) ?? '' } catch { return '' } })
  useEffect(() => { if (!place) void window.desktop.plugins.home().then(setPlace, () => {}) }, [])
  const choose = async () => { const picked = await window.desktop.plugins.pickPlace(); if (picked) { setPlace(picked); try { localStorage.setItem(placeKey, picked) } catch { /* For this time only. */ } } }
  const slash = place.includes('\\') ? '\\' : '/'
  // Only the installed plugin goes by this, so nobody has to think of one.
  const [spare] = useState(() => from.folder ?? 'plugin-' + crypto.randomUUID().slice(0, 6))
  const word = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-$/, ''), id = !from.folder && /^[a-z]/.test(word) && word.length > 1 ? word : spare
  const [busy, setBusy] = useState(false), [error, fail] = useState('')
  const path = root && selected && selected.path !== root.path ? selected.path.slice(root.path.length + 1).replaceAll('\\', '/') : ''
  const submit = async () => {
    setBusy(true)
    fail('')
    try {
      const words = wish.trim()
      const { provider, installations } = useAgent.getState()
      if (words && !installations.some((i) => i.provider === provider && i.available)) throw Error(tr('还没有可用的 {name}，请先在设置里连接。').replace('{name}', AGENT_LABELS[provider]))
      const { dir } = await window.desktop.plugins.develop(name.trim(), id, files ? undefined : place)
      await refreshPlugins()
      // Its folder is a project from the first moment. The plugin is in the sidebar already.
      if (!files && !await openSource(dir, onRoot)) return
      if (!words) return
      const writing = startWriting(dir, [`开发插件「${name.trim()}」：${wish.trim()}`, files && path && sample ? `样例：${path}（相对项目根目录）` : ''].filter(Boolean).join('\n\n'))
      await writing
      done()
    } catch (e) { fail(message(e)) } finally { setBusy(false) }
  }
  return <form className="plugin-build" onSubmit={(e) => { e.preventDefault(); if (!busy && name.trim() && (files ? root && wish.trim() : place)) void submit() }}>
    <h1>{tr('让 Agent 写一个')}</h1>
    <p>{tr('说说想要什么，越随意越好。Agent 在源码目录里写，你边用边改，满意了再安装。')}</p>
    <fieldset className="plugin-ways">
      <label><input type="radio" name="kind" checked={!files} onChange={() => open(false)} />{tr('独立界面')}<small>{tr('挂在侧边栏「插件」下面，和项目无关，手机上也能打开')}</small></label>
      <label><input type="radio" name="kind" checked={files} onChange={() => open(true)} />{tr('打开某类文件')}<small>{tr(root ? '用自己的方式显示和编辑当前项目里的文件' : '需要先打开项目')}</small></label>
    </fieldset>
    <label>{tr('名称')}<input autoFocus value={name} maxLength={40} placeholder={tr(files ? '例如：分镜看板' : '例如：拍摄报价单')} onChange={(e) => setName(e.target.value)} /></label>
    {!files && place && <div className="plugin-place"><span>{tr('源码目录')}</span><code>{place + slash + (name.trim() || '…')}</code>{native && <button type="button" onClick={() => void choose()}>{tr('更改位置')}</button>}</div>}
    <label>{tr('要求')}<textarea value={wish} rows={7} maxLength={4000} placeholder={tr(files ? '它打开什么文件或文件夹，怎样显示，能做哪些修改' : '它做什么，需要记录哪些内容，要不要联网或在后台运行')} onChange={(e) => setWish(e.target.value)} />{!files && <small>{tr('可以不填，先建一个空白的自己写')}</small>}</label>
    <footer>
      {files && path && <label className="plugin-sample"><input type="checkbox" checked={sample} onChange={(e) => useSample(e.target.checked)} />{tr('用选中的内容作样例')} · {path.split('/').at(-1)}</label>}
      <button type="submit" className="primary" disabled={busy || !name.trim() || (files ? !root || !wish.trim() : !place)}>{busy ? <LoaderCircle className="step-spin" /> : tr(files || wish.trim() ? '开始构建' : '建好，我自己写')}</button>
    </footer>
    {error && <p role="alert" className="plugin-alert">{error}</p>}
  </form>
}

/** A plugin adds to what the agents of its projects are told. Nobody should have to guess what that is. */
function AgentGuide({ plugin }: { plugin: PluginInfo }) {
  const tr = useT(), [guides, read] = useState<{ title: string; text: string }[]>([])
  useEffect(() => { void window.desktop.plugins.guides(plugin.key).then(read, () => {}) }, [plugin.key])
  return <section className="plugin-rights plugin-guide"><h2>{tr('给 Agent 的说明')}</h2><p>{tr('只在它的项目里对话时附上。')}</p>
    {guides.map(({ title, text }) => <details key={title}><summary>{title}</summary><pre>{text}</pre></details>)}</section>
}
