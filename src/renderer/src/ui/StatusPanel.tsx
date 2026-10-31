import { Fragment, useState } from 'react'
import { engine } from '../App'
import { useUi } from './store'
import { fmtSize, type WheelMode } from '../canvas/engine'

const CONTROLS = [
  { key: 'expand', label: '展开阈值（px）', min: 120, max: 400, step: 10 },
  { key: 'thumb', label: '缩略图阈值（px）', min: 50, max: 240, step: 10 },
  { key: 'cache', label: '缓存目录上限', min: 50, max: 1000, step: 50 },
] as const

export function StatusPanel() {
  const stats = useUi(s => s.stats)
  const selected = useUi(s => s.selected)
  const [cfg, setCfg] = useState(() => ({ ...engine!.cfg }))
  const [wheel, setWheel] = useState<WheelMode>(() => engine!.wheelMode)
  const rows: [string, string | number][] = stats ? [
    ['帧率', stats.fps], ['本帧绘制节点', stats.drawn], ['已加载目录', stats.loaded],
    ['已释放目录', stats.unloaded], ['缩略图缓存', stats.thumbs], ['当前深度', stats.depth], ['缩放倍数', stats.zoom],
  ] : []
  return (
    <aside id="panel" className="hud">
      {selected && (
        <div className="sel">
          <div className="sel-name" title={selected.name}>{selected.name}</div>
          <div className="sel-meta">{fmtSize(selected.size)} · {new Date(selected.mtime).toLocaleString('zh-CN')}</div>
          <div className="sel-actions">
            <button type="button" onClick={() => engine?.openPreview()}>预览 <kbd>空格</kbd></button>
            <button type="button" onClick={() => window.desktop.reveal(selected.path)}>在文件夹中显示</button>
          </div>
        </div>
      )}
      <details>
        <summary>运行状态</summary>
        {rows.map(([k, v]) => <div className="stat" key={k}><span>{k}</span><span>{v}</span></div>)}
        <div className="ctl">
          <label htmlFor="c-wheel">双指 / 滚轮</label>
          <select id="c-wheel" value={wheel} onChange={e => {
            const v = e.target.value as WheelMode
            engine!.wheelMode = v; setWheel(v)
            try { localStorage.setItem('wheelMode', v) } catch { /* 无存储 */ }
          }}>
            <option value="auto">自动识别</option>
            <option value="trackpad">触控板：双指平移</option>
            <option value="mouse">鼠标：滚轮缩放</option>
          </select>
          {CONTROLS.map(c => (
            <Fragment key={c.key}>
              <label htmlFor={'c-' + c.key}>{c.label}</label><output>{cfg[c.key]}</output>
              <input id={'c-' + c.key} type="range" min={c.min} max={c.max} step={c.step} value={cfg[c.key]}
                onChange={e => { const v = +e.target.value; engine!.cfg[c.key] = v; setCfg({ ...engine!.cfg }) }} />
            </Fragment>
          ))}
        </div>
      </details>
    </aside>
  )
}
