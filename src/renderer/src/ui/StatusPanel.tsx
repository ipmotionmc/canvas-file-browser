import { Select, inOpenSelect } from './Select'
import { useT } from '../preferences/i18n'
import { usePreferences, changePreferences } from '../preferences/store'
import { host, desktop } from '../sources/runtime'
import { GroupBar } from './GroupBar'
import { GenerationStrip } from './GenerationStrip'
import { FolderSize } from './FolderSize'
import { ArrowRight, MousePointer2, Hand, Scan, Plus, Minus, Undo2, Redo2, LoaderCircle } from 'lucide-react'
import { GalleryButton } from './GalleryButton'
import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { engine } from '../App'
import { useUi } from './store'
import { fmtSize } from '../canvas/engine'
import { Icon } from './Icon'
import { newFolder, undoLatest, redoLatest } from './ops'
import { ClickablePath } from './ClickablePath'
import { referenceEntry } from '../agent/actions'

const MOD = host.platform === 'darwin' ? '⌘' : 'Ctrl+'
const CONTROLS = [
  { key: 'expand', label: '放多大展开文件夹', min: 120, max: 400, step: 10 },
  { key: 'thumb', label: '放多大显示缩略图', min: 40, max: 240, step: 10 },
  { key: 'cache', label: '缓存目录上限', min: 50, max: 1000, step: 50 },
] as const

function ZoomButton() {
  const tr = useT()
  const canvas = engine!
  const percent = useSyncExternalStore(canvas.subscribeZoom, canvas.getZoomPercent)
  return <button className="zoom-value" aria-label={tr('回到全局')} onClick={() => canvas.overview()} title={tr('回到全局 · 居中显示全部内容')}>
    {percent < 100000 ? percent : percent.toExponential(1)}%
  </button>
}

// `stats` changes several times a second while the canvas moves. Only these small parts follow it,
// so the toolbar beside them is not drawn again each time.
function GenerationInView({ hidden }: { hidden: boolean }) {
  const generation = useUi(s => s.stats?.generation)
  const selected = useUi(s => s.selected?.path)
  return generation && !hidden ? <GenerationStrip key={generation.id} group={generation} selected={selected} /> : null
}

function ReturnContent() {
  const tr = useT()
  const direction = useUi(s => s.stats?.contentDirection)
  if (direction === undefined) return null
  return <button className="hud return-content" onClick={() => engine?.overview()} title={tr('回到项目全局')}>
    <ArrowRight aria-hidden="true" style={{ transform: `rotate(${direction}rad)` }} />
    {tr('回到内容')}</button>
}

function Diagnostics() {
  const stats = useUi(s => s.stats)
  return stats && <div className="diagnostics">{stats.fps} fps · {stats.loaded} 个目录已加载 · {stats.thumbs} 张缩略图</div>
}

function MapLocation() {
  const tr = useT()
  const stats = useUi(s => s.stats)
  const root = useUi(s => s.root)
  const current = useUi(s => s.crumbs.at(-1))
  const multi = useUi(s => s.multiSelection.length > 1)
  const showMinimap = usePreferences(s => s.settings.showMinimap)
  const mapX = stats?.map.x ?? 0, mapY = stats?.map.y ?? 0
  const mapW = stats?.map.width ?? 1000, mapH = stats?.map.height ?? 700
  const viewport = stats?.map.viewport
  const x = viewport ? Math.max(mapX, viewport.x) : mapX, y = viewport ? Math.max(mapY, viewport.y) : mapY
  const w = viewport ? Math.max(0, Math.min(mapX + mapW, viewport.x + viewport.w) - x) : mapW
  const h = viewport ? Math.max(0, Math.min(mapY + mapH, viewport.y + viewport.h) - y) : mapH
  return (
      <div className="map-location hud">
        {showMinimap && !multi && stats && !stats.emptyProject && !stats.stackedOverview && <div className="minimap-shell">
          <div className="minimap-heading"><span>{tr('全局位置')}</span><div className="minimap-actions">
            <button onClick={() => engine?.overview()} aria-label={tr('回到全局')} title={tr('回到全局')}><Icon name="fit" size={13} /></button>
            <button onClick={() => changePreferences({ showMinimap: false })} aria-label={tr('关闭小地图')} title={tr('关闭小地图，可在浏览设置中重新打开')}><Icon name="close" size={13} /></button>
          </div></div>
          <div className="minimap" aria-label={tr('目录全局定位图')}>
            {stats.map.nodes.map(node => <button key={node.id} title={node.name} aria-label={`定位到 ${node.name}`} onClick={() => engine?.flyToId(node.id)} style={{ left: `${(node.x - mapX) / mapW * 100}%`, top: `${(node.y - mapY) / mapH * 100}%`, width: `${node.w / mapW * 100}%`, height: `${node.h / mapH * 100}%`, background: node.color + '38', borderColor: node.color + '65' }} />)}
            <div className="minimap-viewport" style={{ left: `${(x - mapX) / mapW * 100}%`, top: `${(y - mapY) / mapH * 100}%`, width: `${w / mapW * 100}%`, height: `${h / mapH * 100}%` }} />
          </div>
          <div className="minimap-root" title={root?.path}>{root?.name}</div>
        </div>}
        <div className="location-label"><span className="location-dot" /><span title={current?.path}>{current?.name ?? root?.name}</span><span className="location-count">{stats?.count ?? root?.childCount ?? 0} {' ' + tr('项')}</span></div>
        <div className="location-caption">{stats?.depth ? `第 ${stats.depth} 层 · 缩小看回全局` : tr('放大看里面，缩小看全局')}</div>
      </div>
  )
}

export function StatusPanel() {
  const tr = useT()
  const [hand, setHand] = useState(false)
  const tool = (pan: boolean) => {
    setHand(pan)
    if (engine) engine.handTool = pan
  }
  const layoutEdit = useUi(s => s.layoutEdit)
  const multi = useUi(s => s.multiSelection.length > 1)
  const canRedoFiles = useUi(s => s.canRedoFiles)
  const canUndoFiles = useUi(s => s.canUndoFiles)
  const fileBusy = useUi(s => s.fileBusy)
  const root = useUi(s => s.root)
  const crumbs = useUi(s => s.crumbs)
  const selected = useUi(s => s.selected)
  const inspectorOpen = useUi(s => s.inspectorOpen)
  const renaming = useUi(s => s.renaming)
  const panel = useUi(s => s.canvasPanel)
  const composing = useUi(s => !!s.seedDraft)
  const closePanel = () => useUi.getState().set({ canvasPanel: null })
  const [cfg, setCfg] = useState(() => ({ ...engine!.cfg }))
  const { showMinimap, overviewStacks: stacks, snapToNodes: snap, wheelMode: wheel } = usePreferences(s => s.settings)
  const popup = useRef<HTMLDivElement>(null)
  const current = crumbs.at(-1)
  useEffect(() => {
    if (!panel) return
    const close = (e: PointerEvent) => { if (!popup.current?.contains(e.target as HTMLElement)) closePanel() }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape' && !inOpenSelect(e)) { e.stopImmediatePropagation(); closePanel() } }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', escape, true)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', escape, true) }
  }, [panel])

  useEffect(() => {
    if (!inspectorOpen) return
    const escape = (event: KeyboardEvent) => {
      const state = useUi.getState()
      if (inOpenSelect(event) || event.key !== 'Escape' || state.renaming || state.pathEditing !== null || state.preview || state.codeFocus) return
      event.preventDefault(); event.stopImmediatePropagation()
      state.set({ inspectorOpen: false })
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [inspectorOpen])

  return (
    <>
      <GenerationInView hidden={composing || multi || !!panel || !!renaming || fileBusy} />
      <MapLocation />

      <GroupBar />
      {!layoutEdit.busy && !renaming && <ReturnContent />}
      <nav className="canvas-dock hud" aria-label={tr('画布导航')}>
        <div className="drag-mode">
          <Select className="layout-mode" label={tr('拖动方式')} disabled={layoutEdit.busy || !!renaming || fileBusy}
            value={layoutEdit.active ? 'layout' : 'move'} onChange={value => void engine?.setLayoutMode(value === 'layout')}
            options={[{value:'layout',label:tr('自由摆放')},{value:'move',label:tr('移动文件')}]}/>
        </div>
        <i/>
        <button disabled={fileBusy || !!renaming || layoutEdit.busy || (!canUndoFiles && !layoutEdit.canUndo)}
          title={layoutEdit.busy ? tr('正在保存布局') : tr('撤销上一步 ·') + ' ' + MOD + 'Z'} aria-label={tr('撤销上一步')} onClick={() => void undoLatest()}>
          {layoutEdit.busy ? <LoaderCircle/> : <Undo2/>}
        </button>
        <button disabled={fileBusy || !!renaming || layoutEdit.busy || (!canRedoFiles && !layoutEdit.canRedo)}
          title={tr('重做 ·') + ' ' + MOD + 'Shift+Z'} aria-label={tr('重做')} onClick={() => void redoLatest()}>
          <Redo2/>
        </button>
        <button aria-pressed={!hand} onClick={() => tool(false)} title={tr('拖动空白框选 · Shift 加选 · 停留移入文件夹 · 拖出父框移到上一级')}><MousePointer2/></button>
        <button aria-pressed={hand} onClick={() => tool(true)} title={tr('平移画布')}><Hand/></button>
        <i/>
        <button onClick={() => engine?.zoomBy(1 / 1.3)} title={tr('缩小')}><Minus/></button>
        <ZoomButton />
        <button onClick={() => engine?.zoomBy(1.3)} title={tr('放大')}><Plus/></button>
        <i/>
        <button onClick={() => engine?.fitCurrent()} title={tr('适合当前文件夹')}><Scan/></button>
      </nav>
      {!layoutEdit.active && <div className="gesture-note hud file-mode-note">{tr('拖动将改变文件路径')}</div>}

      {selected && inspectorOpen && <aside className="file-inspector hud" aria-label={tr('选中项详情')}>
        <div className="inspector-kind">{tr('已选中')}{selected.kind === 'dir' ? tr('文件夹') : tr('文件')}</div>
        <div className="inspector-title"><Icon name={selected.kind === 'dir' ? 'folder' : 'file'} size={19} /><strong title={selected.name}>{selected.name}</strong><button className="icon-btn" aria-label={tr('关闭详情')} title={tr('关闭详情（Esc），保留选择')} onClick={() => useUi.getState().set({ inspectorOpen: false })}><Icon name="close" size={14} /></button></div>
        <p>{selected.kind === 'dir' ? `${selected.childCount ?? 0} 项` : fmtSize(selected.size)}<span>·</span>{new Date(selected.mtime).toLocaleDateString(document.documentElement.lang)}</p>
        {selected.kind === 'dir' && <FolderSize key={selected.path} path={selected.path} />}
        <ClickablePath path={selected.path} kind={selected.kind} label="选中项路径" />
        <div className="inspector-actions"><button className="primary" onClick={() => engine?.openPreview()}>{selected.kind === 'dir' ? tr('进入') : tr('预览')} <kbd>{selected.kind === 'dir' ? 'Enter' : tr('空格')}</kbd></button>
          {desktop && <button onClick={() => referenceEntry(selected)}><Icon name="spark" size={14} />{tr('交给 Agent')}</button>}
          {selected.kind === 'dir' ? <button disabled={!!renaming} title={`在「${selected.name}」中新建子文件夹`} onClick={() => void newFolder(selected)}><Icon name="plus" size={14} />{tr('新建子文件夹')}</button> : <button title={tr('用默认应用打开')} onClick={() => void host.open(selected.path)}><Icon name="open" size={14} />{desktop ? tr('系统打开') : tr('下载文件')}</button>}
        </div>
      </aside>}

      <div className="canvas-options hud" ref={popup}>
        {panel && <aside className="canvas-popover" aria-label={panel === 'help' ? tr('浏览指南') : tr('浏览设置')}>
          <div className="popover-heading"><strong>{panel === 'help' ? tr('在文件之间，自由探索') : tr('浏览设置')}</strong><button className="icon-btn" aria-label={tr('关闭面板')} onClick={() => closePanel()}><Icon name="close" size={15} /></button></div>
          {panel === 'help' ? <>
            <p className="help-intro">{tr('每个区域都是一个真实文件夹。往里放大，内容自然出现。')}</p>
            <dl className="help-rows">
              <dt>{tr('平移画布')}</dt><dd>{tr('双指滑动 / 空格拖动')}</dd>
              <dt>{tr('缩放探索')}</dt><dd>{tr('捏合 / 鼠标滚轮')}</dd>
              <dt>{tr('远景预览')}</dt><dd>{tr('点击带数量的叠图，放大查看这片区域')}</dd>
              <dt>{tr('进入文件夹')}</dt><dd>{tr('双击文件夹')}</dd>
              <dt>{tr('移到上一级')}</dt><dd>{tr('拖动子文件夹或同层多选，越过父框或拖到顶部提示')}</dd>
              <dt>{tr('移入文件夹')}</dt><dd>{tr('停留至绿色实线再松开，拖动中按住 Shift 只排版。按住 Alt / Option 起拖可直接移动')}</dd>
              <dt>{tr('解散分组')}</dt><dd>{tr('选中文件夹，Shift +') + ' '}{MOD}G</dd>
              <dt>{tr('对齐素材')}</dt><dd>{tr('长线提示对齐，成对短线提示等距。拖动中按住 Shift 暂停吸附')}</dd>
              <dt>{tr('多选打组')}</dt><dd>{tr('框选或 Shift 加选，')}{MOD}{tr('G 移入新文件夹')}</dd>
              {desktop && <><dt>{tr('批量引用')}</dt><dd>{tr('将多选项拖入对话，或点「交给 Agent」')}</dd></>}
              <dt>{tr('撤销 / 重做')}</dt><dd>{MOD}Z / {MOD}Shift+Z</dd>
              <dt>{tr('选择文件或文件夹')}</dt><dd>{tr('单击卡片 / 目录标题')}</dd>
              <dt>{tr('回到跳转前的视野')}</dt><dd>{tr('顶部后退 / 前进')}</dd>
              <dt>{tr('新建文件 / 文件夹')}</dt><dd>{MOD}N / ⇧{MOD}N</dd>
              <dt>{tr('复制 / 剪切 / 粘贴')}</dt><dd>{MOD}C / {MOD}X / {MOD}V</dd>
              <dt>{tr('重命名 / 删除')}</dt><dd>F2 / {host.platform === 'darwin' ? '⌘⌫' : 'Delete'}</dd>
              <dt>{tr('预览文件')}</dt><dd>{tr('双击 /') + ' '}<kbd>{tr('空格')}</kbd></dd>
              <dt>{tr('自由排版')}</dt><dd>{tr('默认直接拖动节点摆放')}</dd>
              <dt>{tr('移动整个文件夹')}</dt><dd>{tr('拖标题栏或边框')}</dd>
              <dt>{tr('收紧多余留白')}</dt><dd>{tr('右键 → 画布布局 → 收紧容器留白')}</dd>
              <dt>{tr('调整文件夹尺寸')}</dt><dd>{tr('选中后拖动边角手柄，或右键 → 更多操作 → 文件夹详情')}</dd>
              <dt>{tr('输入路径')}</dt><dd><kbd>{MOD}L</kbd></dd>
              <dt>{tr('居中显示全部内容')}</dt><dd>{tr('点击缩放百分比，或按') + ' '}<kbd>{MOD}0</kbd></dd>
            </dl>
            <div className="help-foot">{tr('移出子文件夹会改变磁盘路径。按 Esc 取消拖动，松手后可撤销。')}</div>
          </> : <>
            <GalleryButton path={current?.path ?? root?.path} />
            <label className="setting-toggle"><span>{tr('显示小地图')}<small>{tr('在画布右下角显示')}</small></span><input type="checkbox" checked={showMinimap} onChange={e => changePreferences({ showMinimap: e.target.checked })} /></label>
            <label className="setting-toggle">
              <span>{tr('远景叠放')}<small>{tr('缩远时合并预览，点击展开')}</small></span>
              <input type="checkbox" checked={stacks} onChange={e => changePreferences({ overviewStacks: e.target.checked })} />
            </label>
            <label className="setting-toggle">
              <span>{tr('对齐吸附')}<small>{tr('拖动中按住 Shift 暂停吸附')}</small></span>
              <input type="checkbox" checked={snap} onChange={e => changePreferences({ snapToNodes: e.target.checked })} />
            </label>
            <div className="setting-label">{tr('鼠标与触控板')}</div>
            <Select id="c-wheel" label={tr('鼠标与触控板')} value={wheel} onChange={wheelMode => changePreferences({ wheelMode })}
              options={[{value:'auto',label:tr('自动识别输入设备')},{value:'trackpad',label:tr('触控板：双指平移，捏合缩放')},{value:'mouse',label:tr('鼠标：滚轮缩放')}]}/>
            <details className="advanced-settings"><summary>{tr('高级设置与运行状态')}</summary>
              <div className="ctl">{CONTROLS.map(c => <Fragment key={c.key}>
                <label htmlFor={'c-' + c.key}>{tr(c.label)}</label><output>{cfg[c.key]}</output>
                <input id={'c-' + c.key} type="range" min={c.min} max={c.max} step={c.step} value={cfg[c.key]} onChange={e => { engine!.setConfig(c.key, +e.target.value); setCfg({ ...engine!.cfg }) }} />
              </Fragment>)}</div>
              <Diagnostics />
            </details>
          </>}
        </aside>}
        {selected && <button className={'icon-btn' + (inspectorOpen ? ' active' : '')} aria-label={tr('选中项详情')} aria-expanded={inspectorOpen} title={`查看「${selected.name}」的详情${selected.kind === 'dir' ? '与布局' : ''}`} onClick={() => { closePanel(); useUi.getState().set({ inspectorOpen: !inspectorOpen }) }}><Icon name="info" size={18} /></button>}
      </div>
    </>
  )
}
