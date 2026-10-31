import { FolderSize } from './FolderSize'
import { GalleryButton } from './GalleryButton'
import { Fragment, useEffect, useRef, useState } from 'react'
import { engine } from '../App'
import { useUi } from './store'
import { fmtSize, type WheelMode } from '../canvas/engine'
import { Icon } from './Icon'
import { newFolder } from './ops'
import { ClickablePath } from './ClickablePath'
import { referenceEntry } from '../agent/actions'

const MOD = window.desktop.platform === 'darwin' ? '⌘' : 'Ctrl+'
const CONTROLS = [
  { key: 'expand', label: '放多大展开文件夹', min: 120, max: 400, step: 10 },
  { key: 'thumb', label: '放多大显示缩略图', min: 50, max: 240, step: 10 },
  { key: 'cache', label: '缓存目录上限', min: 50, max: 1000, step: 50 },
] as const

export function StatusPanel() {
  const layoutEdit = useUi(s => s.layoutEdit)
  const stats = useUi(s => s.stats)
  const root = useUi(s => s.root)
  const crumbs = useUi(s => s.crumbs)
  const selected = useUi(s => s.selected)
  const inspectorOpen = useUi(s => s.inspectorOpen)
  const renaming = useUi(s => s.renaming)
  const [panel, setPanel] = useState<'help' | 'settings' | null>(null)
  const [cfg, setCfg] = useState(() => ({ ...engine!.cfg }))
  const [wheel, setWheel] = useState<WheelMode>(() => engine!.wheelMode)
  const [showMinimap, setShowMinimap] = useState(() => {
    try { return localStorage.getItem('showMinimap') !== 'false' } catch { return true }
  })
  const changeMinimap = (visible: boolean) => {
    setShowMinimap(visible)
    try { localStorage.setItem('showMinimap', String(visible)) } catch { /* 无存储 */ }
  }
  const popup = useRef<HTMLDivElement>(null)
  const current = crumbs.at(-1)
  useEffect(() => {
    if (!panel) return
    const close = (e: PointerEvent) => { if (!popup.current?.contains(e.target as HTMLElement)) setPanel(null) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setPanel(null) } }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', escape, true)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', escape, true) }
  }, [panel])

  useEffect(() => {
    if (!inspectorOpen) return
    const escape = (event: KeyboardEvent) => {
      const state = useUi.getState()
      if (event.key !== 'Escape' || state.renaming || state.pathEditing !== null || state.preview || state.codeFocus) return
      event.preventDefault(); event.stopImmediatePropagation()
      state.set({ inspectorOpen: false })
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [inspectorOpen])

  const mapX = stats?.map.x ?? 0, mapY = stats?.map.y ?? 0
  const mapW = stats?.map.width ?? 1000, mapH = stats?.map.height ?? 700
  const viewport = stats?.map.viewport
  const x = viewport ? Math.max(mapX, viewport.x) : mapX, y = viewport ? Math.max(mapY, viewport.y) : mapY
  const w = viewport ? Math.max(0, Math.min(mapX + mapW, viewport.x + viewport.w) - x) : mapW
  const h = viewport ? Math.max(0, Math.min(mapY + mapH, viewport.y + viewport.h) - y) : mapH
  return (
    <>
      <div className="map-location hud">
        {showMinimap && stats && (stats.depth > 0 || parseFloat(stats.zoom) > 1.35) && <div className="minimap-shell">
          <div className="minimap-heading"><span>全局位置</span><div className="minimap-actions">
            <button onClick={() => engine?.overview()} aria-label="回到全局" title="回到全局"><Icon name="fit" size={13} /></button>
            <button onClick={() => changeMinimap(false)} aria-label="关闭小地图" title="关闭小地图，可在浏览设置中重新打开"><Icon name="close" size={13} /></button>
          </div></div>
          <div className="minimap" aria-label="目录全局定位图">
            {stats.map.nodes.map(node => <button key={node.id} title={node.name} aria-label={`定位到 ${node.name}`} onClick={() => engine?.flyToId(node.id)} style={{ left: `${(node.x - mapX) / mapW * 100}%`, top: `${(node.y - mapY) / mapH * 100}%`, width: `${node.w / mapW * 100}%`, height: `${node.h / mapH * 100}%`, background: node.color + '38', borderColor: node.color + '65' }} />)}
            <div className="minimap-viewport" style={{ left: `${(x - mapX) / mapW * 100}%`, top: `${(y - mapY) / mapH * 100}%`, width: `${w / mapW * 100}%`, height: `${h / mapH * 100}%` }} />
          </div>
          <div className="minimap-root" title={root?.path}>{root?.name}</div>
        </div>}
        <div className="location-label"><span className="location-dot" /><span title={current?.path}>{current?.name ?? root?.name}</span><span className="location-count">{stats?.count ?? root?.childCount ?? 0} 项</span></div>
        <div className="location-caption">{stats?.depth ? `第 ${stats.depth} 层 · 缩小看回全局` : '放大看里面，缩小看全局'}</div>
        {layoutEdit.active && (layoutEdit.canUndo || layoutEdit.busy) && <div className="layout-status" role="status">
          <span className={'layout-indicator' + (layoutEdit.busy ? ' saving' : '')} />
          <span title={layoutEdit.status}>{layoutEdit.busy ? '正在保存…' : layoutEdit.status.startsWith('已撤销') ? '已撤销' : layoutEdit.status.startsWith('已保存') ? '布局已保存' : layoutEdit.status}</span>
          <button disabled={!layoutEdit.canUndo || layoutEdit.busy} onClick={() => void engine?.layoutEditor.undo()} title={`${MOD}Z`}>撤销</button>
        </div>}
      </div>

      <nav className="canvas-dock hud" aria-label="画布导航">
        <button className="dock-overview" onClick={() => engine?.overview()} title={`回到全局（${MOD}0）`}><Icon name="map" size={17} /><span>全局</span></button>
        <button className="icon-btn" onClick={() => engine?.up()} disabled={crumbs.length < 2} aria-label="返回上一层" title="返回上一层"><Icon name="up" size={17} /></button>
        <span className="toolbar-divider" />
        <button className="icon-btn" onClick={() => engine?.zoomBy(1 / 1.5)} aria-label="缩小" title={`缩小（${MOD}−）`}><Icon name="minus" size={18} /></button>
        <output className="zoom-value" title="相对于全局视图的缩放倍数">{stats?.zoom ?? '1.00×'}</output>
        <button className="icon-btn" onClick={() => engine?.zoomBy(1.5)} aria-label="放大" title={`放大（${MOD}+）`}><Icon name="plus" size={18} /></button>
        <span className="toolbar-divider" />
        <button className="icon-btn" onClick={() => engine?.fitCurrent()} aria-label="适合当前文件夹" title="适合当前文件夹"><Icon name="fit" size={17} /></button>
        <span className="toolbar-divider" />
        <GalleryButton path={current?.path ?? root?.path} />
      </nav>
      <div className={'gesture-note hud' + (layoutEdit.active ? '' : ' file-mode-note')}>{layoutEdit.active ? '拖动摆放 · 空白平移 · 滚轮缩放' : '移动文件模式 · 拖进文件夹会改变磁盘路径'}</div>

      {selected && inspectorOpen && <aside className="file-inspector hud" aria-label="选中项详情">
        <div className="inspector-kind">已选中{selected.kind === 'dir' ? '文件夹' : '文件'}</div>
        <div className="inspector-title"><Icon name={selected.kind === 'dir' ? 'folder' : 'file'} size={19} /><strong title={selected.name}>{selected.name}</strong><button className="icon-btn" aria-label="关闭详情" title="关闭详情（Esc），保留选择" onClick={() => useUi.getState().set({ inspectorOpen: false })}><Icon name="close" size={14} /></button></div>
        <p>{selected.kind === 'dir' ? `${selected.childCount ?? 0} 项` : fmtSize(selected.size)}<span>·</span>{new Date(selected.mtime).toLocaleDateString('zh-CN')}</p>
        {selected.kind === 'dir' && <FolderSize key={selected.path} path={selected.path} />}
        <ClickablePath path={selected.path} kind={selected.kind} label="选中项路径" />
        <div className="inspector-actions"><button className="primary" onClick={() => engine?.openPreview()}>{selected.kind === 'dir' ? '进入' : '预览'} <kbd>{selected.kind === 'dir' ? 'Enter' : '空格'}</kbd></button>
          <button onClick={() => referenceEntry(selected)}><Icon name="spark" size={14} />交给 Agent</button>
          {selected.kind === 'dir' ? <button disabled={!!renaming} title={`在「${selected.name}」中新建子文件夹`} onClick={() => void newFolder(selected)}><Icon name="plus" size={14} />新建子文件夹</button> : <button title="用默认应用打开" onClick={() => void window.desktop.open(selected.path)}><Icon name="open" size={14} />系统打开</button>}
        </div>
      </aside>}

      <div className="canvas-options hud" ref={popup}>
        {panel && <aside className="canvas-popover" aria-label={panel === 'help' ? '浏览指南' : '浏览设置'}>
          <div className="popover-heading"><strong>{panel === 'help' ? '在文件之间，自由探索' : '浏览设置'}</strong><button className="icon-btn" aria-label="关闭面板" onClick={() => setPanel(null)}><Icon name="close" size={15} /></button></div>
          {panel === 'help' ? <>
            <p className="help-intro">每个区域都是一个真实文件夹。往里放大，内容自然出现。</p>
            <dl className="help-rows">
              <dt>平移画布</dt><dd>双指滑动 / 拖动空白</dd>
              <dt>缩放探索</dt><dd>捏合 / 鼠标滚轮</dd>
              <dt>进入文件夹</dt><dd>双击文件夹</dd>
              <dt>选择文件或文件夹</dt><dd>单击卡片 / 目录标题</dd>
              <dt>回到跳转前的视野</dt><dd>顶部后退 / 前进</dd>
              <dt>新建文件 / 文件夹</dt><dd>{MOD}N / ⇧{MOD}N</dd>
              <dt>复制 / 剪切 / 粘贴</dt><dd>{MOD}C / {MOD}X / {MOD}V</dd>
              <dt>重命名 / 删除</dt><dd>F2 / {window.desktop.platform === 'darwin' ? '⌘⌫' : 'Delete'}</dd>
              <dt>预览文件</dt><dd>双击 / <kbd>空格</kbd></dd>
              <dt>自由排版</dt><dd>默认直接拖动节点摆放</dd>
              <dt>移动整个文件夹</dt><dd>拖标题栏或边框</dd>
              <dt>收紧多余留白</dt><dd>文件夹菜单 → 收紧容器留白</dd>
              <dt>调整文件夹尺寸</dt><dd>选中后拖手柄，或右键 → 文件夹详情与布局</dd>
              <dt>输入路径</dt><dd><kbd>{MOD}L</kbd></dd>
              <dt>回到全局</dt><dd><kbd>{MOD}0</kbd></dd>
            </dl>
            <div className="help-foot">切换「移动文件」后，拖进文件夹可改变磁盘位置。右键可以重命名、新建；<kbd>{MOD}Z</kbd> 撤销操作。</div>
          </> : <>
            <label className="setting-toggle"><span>显示小地图<small>放大或进入子目录时显示</small></span><input type="checkbox" checked={showMinimap} onChange={e => changeMinimap(e.target.checked)} /></label>
            <label className="setting-label" htmlFor="c-wheel">鼠标与触控板</label>
            <select id="c-wheel" value={wheel} onChange={e => {
              const v = e.target.value as WheelMode
              engine!.wheelMode = v; setWheel(v)
              try { localStorage.setItem('wheelMode', v) } catch { /* 无存储 */ }
            }}><option value="auto">自动识别输入设备</option><option value="trackpad">触控板：双指平移，捏合缩放</option><option value="mouse">鼠标：滚轮缩放</option></select>
            <details className="advanced-settings"><summary>高级设置与运行状态</summary>
              <div className="ctl">{CONTROLS.map(c => <Fragment key={c.key}>
                <label htmlFor={'c-' + c.key}>{c.label}</label><output>{cfg[c.key]}</output>
                <input id={'c-' + c.key} type="range" min={c.min} max={c.max} step={c.step} value={cfg[c.key]} onChange={e => { engine!.cfg[c.key] = +e.target.value; setCfg({ ...engine!.cfg }) }} />
              </Fragment>)}</div>
              {stats && <div className="diagnostics">{stats.fps} fps · {stats.loaded} 个目录已加载 · {stats.thumbs} 张缩略图</div>}
            </details>
          </>}
        </aside>}
        {selected && <button className={'icon-btn' + (inspectorOpen ? ' active' : '')} aria-label="选中项详情" aria-expanded={inspectorOpen} title={`查看「${selected.name}」的详情${selected.kind === 'dir' ? '与布局' : ''}`} onClick={() => { setPanel(null); useUi.getState().set({ inspectorOpen: !inspectorOpen }) }}><Icon name="info" size={18} /></button>}
        <button className={'icon-btn' + (panel === 'help' ? ' active' : '')} aria-label="浏览指南" aria-expanded={panel === 'help'} title="浏览指南" onClick={() => { useUi.getState().set({ inspectorOpen: false }); setPanel(panel === 'help' ? null : 'help') }}><Icon name="help" size={18} /></button>
        <button className={'icon-btn' + (panel === 'settings' ? ' active' : '')} aria-label="浏览设置" aria-expanded={panel === 'settings'} title="浏览设置" onClick={() => { useUi.getState().set({ inspectorOpen: false }); setPanel(panel === 'settings' ? null : 'settings') }}><Icon name="settings" size={18} /></button>
      </div>
    </>
  )
}
