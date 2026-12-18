import { useT } from '../preferences/i18n'
import { useEffect, useState } from 'react'
import { engine } from '../App'
import { useUi } from './store'
import { GalleryButton } from './GalleryButton'

const format = (value: number) => String(Math.ceil(value * 10) / 10)

/** Accessible counterpart to the canvas handles, also usable when an edge is off-screen. */
export function FolderSize({ path }: { path: string }) {
  const tr = useT()
  useUi(s => s.stats)
  const mode = useUi(s => s.layoutEdit)
  const size = engine?.folderSize(path)
  const [width, setWidth] = useState(''), [height, setHeight] = useState('')
  const [editing, setEditing] = useState(false), [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!editing && size) { setWidth(format(size.width)); setHeight(format(size.height)) }
  }, [path, size?.width, size?.height, editing])
  if (!size) return null
  const disabled = !mode.active || mode.busy || saving || !size.ready
  return <form className="folder-size" aria-label="文件夹尺寸" onFocus={() => setEditing(true)} onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setEditing(false)
  }} onSubmit={e => {
    e.preventDefault()
    if (disabled || !Number.isFinite(+width) || !Number.isFinite(+height)) return
    setSaving(true)
    // Preserve the untouched axis exactly instead of committing its rounded display value.
    const nextWidth = width === format(size.width) ? size.width : +width
    const nextHeight = height === format(size.height) ? size.height : +height
    void engine?.resizeFolder(path, nextWidth, nextHeight).finally(() => { setSaving(false); setEditing(false) })
  }}>
    <div className="folder-size-title">文件夹尺寸<span>画布单位</span></div>
    <div className="folder-size-fields">
      <label>宽<input aria-label="文件夹宽度" type="number" step="any" min={format(size.minWidth)} max={100000000} required disabled={disabled} value={width} onChange={e => setWidth(e.target.value)} /></label>
      <label>高<input aria-label="文件夹高度" type="number" step="any" min={format(size.minHeight)} max={100000000} required disabled={disabled} value={height} onChange={e => setHeight(e.target.value)} /></label>
      <button type="submit" disabled={disabled}>{saving ? tr('保存中') : '应用'}</button>
    </div>
    <div className="folder-size-hint">{!mode.active ? '切换到自由摆放后可调整' : !size.ready ? '正在读取内部内容…' : `最小 ${format(size.minWidth)} × ${format(size.minHeight)}，保留全部内容`}</div>
    {mode.active && <>
      <div className="folder-size-hint">拖动边角调整外框，素材保持原位和大小</div>
      <button className="folder-arrange" type="button" disabled={disabled} onClick={() => { void engine?.arrangeFolder(path) }}>按当前宽度自动整理</button>
      <GalleryButton path={path} />
      <button className="folder-compact" type="button" disabled={disabled} title="收紧右侧和底部留白，内部节点保持原位和原大小" onClick={() => { void engine?.compactFolder(path) }}>{tr('收紧容器留白')}</button>
    </>}
  </form>
}
