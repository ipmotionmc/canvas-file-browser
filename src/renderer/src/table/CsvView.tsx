import { useEffect, useMemo, useRef, useState } from 'react'
import { csvColumns, csvTagColor, csvValues, CSV_FIELD_LABELS, CSV_FIELD_SYMBOLS, type CsvAttachment, type CsvColumn, type CsvFieldType, type CsvSchema, type CsvSnapshot } from '@core/csvTable'
import { entryRevision, type Entry } from '@core/types'
import { engine } from '../App'
import { Icon } from '../ui/Icon'
import { referenceEntry } from '../agent/actions'

interface FieldDraft { column: CsvColumn; type: CsvFieldType; width: number; options: string; revision: string | null }
const defaultWidth = (column: CsvColumn) => column.width ?? (column.type === 'attachment' ? 200 : column.type === 'number' ? 110 : column.type === 'text' ? 260 : 165)

/** Reading uses the available canvas area; the file node keeps its saved layout. */
export function CsvView({ entry, onRaw }: { entry: Entry; onRaw: () => void }) {
  const box = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null)
  const [snapshot, setSnapshot] = useState<CsvSnapshot | null>(null)
  const [error, setError] = useState(''), [loading, setLoading] = useState(true), [refresh, setRefresh] = useState(0)
  const [query, setQuery] = useState(''), [sort, setSort] = useState<{ index: number; direction: 1 | -1 } | null>(null)
  const [draft, setDraft] = useState<FieldDraft | null>(null), [saving, setSaving] = useState(false), [saveError, setSaveError] = useState('')
  const [attachments, setAttachments] = useState<Map<string, CsvAttachment>>(new Map()), [image, setImage] = useState<CsvAttachment | null>(null)
  const [saved, setSaved] = useState(false)
  const revision = entryRevision(entry)
  useEffect(() => {
    let alive = true
    setLoading(true); setError('')
    void window.desktop.csv.read(entry.path).then(value => { if (alive) { setSnapshot(value); setLoading(false) } }).catch(error => { if (alive) { setError(String(error)); setLoading(false) } })
    return () => { alive = false }
  }, [entry.path, revision, refresh])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const unsubscribe = window.desktop.onDirectoryChange(() => { clearTimeout(timer); timer = setTimeout(() => setRefresh(value => value + 1), 200) })
    return () => { clearTimeout(timer); unsubscribe() }
  }, [])
  const columns = useMemo(() => snapshot ? csvColumns(snapshot.data, snapshot.schema) : [], [snapshot])
  const rows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    let result = (snapshot?.data.rows ?? []).map((cells, index) => ({ cells, index })).filter(row => !needle || row.cells.some(value => value.toLocaleLowerCase().includes(needle)))
    if (sort && columns[sort.index]) {
      const field = columns[sort.index]
      result = [...result].sort((a, b) => {
        const left = a.cells[field.index] ?? '', right = b.cells[field.index] ?? ''
        if (!left || !right) return !left && !right ? a.index - b.index : !left ? 1 : -1
        const numeric = field.type === 'number' && Number.isFinite(Number(left)) && Number.isFinite(Number(right))
        return (numeric ? Number(left) - Number(right) : left.localeCompare(right, 'zh-CN', { numeric: true })) * sort.direction || a.index - b.index
      })
    }
    return result
  }, [snapshot, columns, query, sort])
  const visibleRows = rows.slice(0, 1000)
  const attachmentRefs = useMemo(() => [...new Set(rows.slice(0, 1000).flatMap(row => columns.filter(c => c.type === 'attachment').flatMap(c => csvValues(row.cells[c.index] ?? ''))))], [rows, columns])
  useEffect(() => {
    let alive = true
    setAttachments(new Map())
    void (async () => {
      const resolved = new Map<string, CsvAttachment>()
      for (let offset = 0; alive && offset < attachmentRefs.length; offset += 500) {
        const batch = attachmentRefs.slice(offset, offset + 500)
        try { for (const item of await window.desktop.csv.attachments(entry.path, batch)) resolved.set(item.reference, item) }
        catch (error) { for (const reference of batch) resolved.set(reference, { reference, error: String(error) }) }
        if (alive) setAttachments(new Map(resolved))
      }
    })()
    return () => { alive = false }
  }, [entry.path, attachmentRefs, refresh])

  useEffect(() => {
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const element = box.current, rect = engine?.codeRect(entry.path)
      if (!element) return
      if (!rect) { element.style.visibility = 'hidden'; return }
      element.style.visibility = 'visible'
      const parent = element.parentElement!
      const margin = parent.clientWidth < 500 ? 12 : 24, top = 120
      const bottom = engine!.bottomInset ? engine!.bottomInset + 85 : 24
      element.style.transform = `translate(${margin}px, ${top}px)`
      element.style.width = `${Math.max(240, parent.clientWidth - margin * 2)}px`
      element.style.height = `${Math.max(160, parent.clientHeight - top - bottom)}px`
    }
    tick()
    const element = box.current!
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); event.stopPropagation(); engine?.wheel(event, event.clientX, event.clientY) }
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => { cancelAnimationFrame(raf); element.removeEventListener('wheel', wheel) }
  }, [entry.path])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault(); event.stopImmediatePropagation()
      if (image) setImage(null)
      else if (draft) { if (!saving) setDraft(null) }
      else engine?.closeReader()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [image, draft, saving])

  const openField = (column: CsvColumn) => {
    if (!snapshot || saving) return
    setSaveError(''); setSaved(false)
    setDraft({ column, type: column.type, width: defaultWidth(column), options: column.options?.join('\n') ?? '', revision: snapshot.revision })
  }
  const saveField = async () => {
    if (!snapshot || !draft || saving || snapshot.schemaError) return
    setSaving(true); setSaveError('')
    try {
      if (snapshot.revision !== draft.revision) throw new Error('字段配置已更新，请关闭设置并重新打开后再修改。')
      const next = { name: draft.column.name, occurrence: draft.column.occurrence, type: draft.type, width: draft.width, ...(['singleSelect', 'multiSelect'].includes(draft.type) ? { options: draft.options.split('\n').map(s => s.trim()).filter(Boolean) } : {}) }
      const schema: CsvSchema = { version: 1, columns: [...snapshot.schema.columns.filter(c => !(c.name === next.name && (c.occurrence ?? 0) === (next.occurrence ?? 0))), next] }
      const result = await window.desktop.csv.saveSchema(entry.path, schema, draft.revision)
      if (!result.ok) throw new Error(result.error)
      setSnapshot(current => current && { ...current, schema, revision: result.revision }); setDraft(null); setSaved(true)
      void engine?.refreshLoaded()
    } catch (error) { setSaveError(error instanceof Error ? error.message : String(error)) }
    finally { setSaving(false) }
  }
  const sorted = (column: CsvColumn, direction: 1 | -1) => { setSort({ index: column.index, direction }); setDraft(null) }

  return <>
    <div className="reader-tools"><span title={entry.path}>{entry.name}</span><button onClick={onRaw}><Icon name="path" size={13} />原文</button><button onClick={() => engine?.closeReader()}><Icon name="back" size={14} />返回画布 <kbd>Esc</kbd></button></div>
    <section className="csv-view" ref={box} aria-label={`${entry.name} 表格视图`} style={{ visibility: 'hidden' }}>
      <header className="csv-toolbar"><span className="csv-view-label"><Icon name="table" size={15} />表格</span><span className="csv-record-count">{snapshot?.data.rows.length ?? '—'} 条记录</span><div className="csv-toolbar-actions"><input type="search" aria-label="搜索表格内容" placeholder="搜索内容…" value={query} onChange={e => setQuery(e.target.value)} /><button className="icon-btn" title="刷新表格与附件" aria-label="刷新表格与附件" onClick={() => setRefresh(value => value + 1)}><Icon name="refresh" size={14} /></button><button className="csv-to-agent" onClick={() => referenceEntry(entry)}><Icon name="spark" size={14} />交给 Agent</button></div></header>
      {error ? <div className="csv-empty" role="alert"><strong>暂时无法显示表格</strong><p>{error}</p><button onClick={onRaw}>查看原文</button></div> : !snapshot ? <div className="csv-empty">正在读取表格…</div> : !columns.length ? <div className="csv-empty"><Icon name="table" size={28} /><strong>这是一张空表格</strong><p>让 Agent 写入表头和内容，保存后会自动显示。</p><button onClick={() => referenceEntry(entry)}>交给 Agent</button></div> : <div className="csv-scroll" ref={body}>
        <table style={{ width: 42 + columns.reduce((width, column) => width + defaultWidth(column), 0) }}><colgroup><col style={{ width: 42 }} />{columns.map(column => <col key={column.index} style={{ width: defaultWidth(column) }} />)}</colgroup><thead><tr><th className="csv-row-number" aria-label="行号">#</th>{columns.map(column => <th key={column.index} scope="col"><button aria-label={`设置字段 ${column.label}`} title={`${column.label} · ${CSV_FIELD_LABELS[column.type]}${column.inferred ? '（自动识别）' : ''}`} onClick={() => openField(column)}><span className={'csv-field-symbol ' + column.type}>{CSV_FIELD_SYMBOLS[column.type]}</span><span>{column.label}</span>{sort?.index === column.index && <span>{sort.direction === 1 ? '↑' : '↓'}</span>}<Icon name="down" size={12} /></button></th>)}</tr></thead><tbody>{visibleRows.map(row => <tr key={row.index}><th className="csv-row-number" scope="row">{row.index + 1}</th>{columns.map(column => <td key={column.index} className={'csv-cell ' + column.type}><Cell value={row.cells[column.index] ?? ''} column={column} attachments={attachments} onImage={setImage} /></td>)}</tr>)}</tbody></table>
        {!visibleRows.length && <div className="csv-empty">{query ? '没有找到匹配的记录' : '暂无记录，表头已准备好。'}</div>}
      </div>}
      <footer className="csv-footer"><span>{loading ? '正在同步…' : query ? `匹配 ${rows.length} / ${snapshot?.data.rows.length ?? 0} 条` : saved ? '字段设置已保存' : '内容由 Agent 修改 · 点击列标题设置字段'}{rows.length > 1000 ? ' · 当前显示前 1000 条，请搜索缩小范围' : ''}</span>{sort && <button onClick={() => setSort(null)}>恢复文件顺序</button>}</footer>
      {(snapshot?.schemaError || snapshot?.data.warning) && <div className="csv-warning" role="status">{snapshot.schemaError ?? snapshot.data.warning}</div>}
      {draft && <><button className="csv-settings-scrim" aria-label="关闭字段设置" disabled={saving} onClick={() => setDraft(null)} /><aside className="csv-field-settings" aria-label="字段设置"><header><strong>{draft.column.label}</strong><button className="icon-btn" aria-label="关闭字段设置面板" disabled={saving} onClick={() => setDraft(null)}><Icon name="close" size={14} /></button></header><label>字段类型<select aria-label="字段类型" value={draft.type} disabled={saving || !!snapshot?.schemaError} onChange={e => setDraft({ ...draft, type: e.target.value as CsvFieldType })}>{Object.entries(CSV_FIELD_LABELS).map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select></label><label>列宽<input aria-label="表格列宽" type="number" min={90} max={800} value={draft.width} disabled={saving} onChange={e => setDraft({ ...draft, width: Number(e.target.value) })} /></label>{['singleSelect', 'multiSelect'].includes(draft.type) && <label>选项 · 每行一个<textarea aria-label="字段选项" rows={4} value={draft.options} disabled={saving} onChange={e => setDraft({ ...draft, options: e.target.value })} /></label>}{draft.type === 'multiSelect' && <p>多个值用 | 分隔，也支持 JSON 字符串数组。</p>}{draft.type === 'attachment' && <p>相对于 CSV 的图片路径，如 images/镜头01.png。多个附件用 | 分隔，也支持 JSON 字符串数组。图片须在当前素材库内。</p>}<div className="csv-sort-actions"><button onClick={() => sorted(draft.column, 1)} disabled={saving}>升序 ↑</button><button onClick={() => sorted(draft.column, -1)} disabled={saving}>降序 ↓</button></div>{(saveError || snapshot?.schemaError) && <p className="csv-setting-error" role="alert">{saveError || snapshot?.schemaError}</p>}<button className="primary csv-save-field" disabled={saving || !!snapshot?.schemaError} onClick={() => void saveField()}>{saving ? '保存中…' : '保存字段设置'}</button><small>设置保存到同名 .schema.json，CSV 内容保持原样。</small></aside></>}
      {image?.url && <div className="csv-image-viewer" role="dialog" aria-label="附件图片预览" onClick={() => setImage(null)}><button className="icon-btn" aria-label="关闭附件预览" onClick={() => setImage(null)}><Icon name="close" size={18} /></button><img src={image.url} alt={image.reference} onClick={event => event.stopPropagation()} /><span>{image.reference}</span></div>}
    </section>
  </>
}

function Cell({ value, column, attachments, onImage }: { value: string; column: CsvColumn; attachments: Map<string, CsvAttachment>; onImage: (image: CsvAttachment) => void }) {
  if (!value) return <span className="csv-empty-cell">—</span>
  if (column.type === 'singleSelect' || column.type === 'multiSelect') return <div className="csv-tags">{(column.type === 'singleSelect' ? [value] : csvValues(value)).map((tag, i) => <span key={i} title={tag} style={{ color: csvTagColor(tag), backgroundColor: csvTagColor(tag) + '18' }}>{column.type === 'singleSelect' && <i style={{ background: csvTagColor(tag) }} />}{tag}</span>)}</div>
  if (column.type === 'attachment') return <div className="csv-attachments">{csvValues(value).map((reference, i) => <Attachment key={reference + i} item={attachments.get(reference) ?? { reference }} onImage={onImage} />)}</div>
  return <span className="csv-text-value" title={value}>{value}</span>
}

function Attachment({ item, onImage }: { item: CsvAttachment; onImage: (image: CsvAttachment) => void }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [item.url])
  const label = item.reference.split(/[/\\]/).at(-1) || item.reference
  return item.url && !failed ? <button className="csv-attachment" title={item.reference} aria-label={`预览图片 ${label}`} onClick={() => onImage(item)}><img src={item.url} alt={label} loading="lazy" onError={() => setFailed(true)} /><span>{label}</span></button> : <span className="csv-attachment-missing" title={item.error ?? (failed ? '浏览器无法解码这张图片' : '正在读取附件')}><Icon name="file" size={16} /><span>{label}<small>{item.error ?? (failed ? '无法显示图片' : '读取中…')}</small></span></span>
}
