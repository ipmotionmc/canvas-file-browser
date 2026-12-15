import { useT } from '../preferences/i18n'
import { Layers, MousePointer2 } from 'lucide-react'
import { defaultWidth } from './Cells'
import { CsvGrid } from './CsvGrid'
import { useUi } from '../ui/store'
import { host, desktop } from '../sources/runtime'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  csvColumns,
  csvValues,
  CSV_FIELD_LABELS,
  type CsvAttachment,
  type CsvColumn,
  type CsvFieldType,
  type CsvSchema,
  type CsvSnapshot,
} from '@core/csvTable'
import { entryRevision, type Entry } from '@core/types'
import { engine } from '../App'
import { Icon } from '../ui/Icon'
import { existingCommentsPrompt, cutPrompt, looksLikeTimeline } from '@core/skills'
import { referenceEntry } from '../agent/actions'

interface FieldDraft {
  column: CsvColumn
  type: CsvFieldType
  width: number
  options: string
  revision: string | null
}

/** Reading uses the available canvas area; the file node keeps its saved layout. */
export function CsvView({ entry, tab, onRaw }: { entry: Entry; tab: boolean; onRaw: () => void }) {
  const tr = useT()
  const box = useRef<HTMLDivElement>(null)
  const [snapshot, setSnapshot] = useState<CsvSnapshot | null>(null)
  const [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [refresh, setRefresh] = useState(0)
  const [query, setQuery] = useState(''),
    [sort, setSort] = useState<{ index: number; direction: 1 | -1 } | null>(null)
  const [draft, setDraft] = useState<FieldDraft | null>(null),
    [saving, setSaving] = useState(false),
    [saveError, setSaveError] = useState('')
  const [attachments, setAttachments] = useState<Map<string, CsvAttachment>>(new Map()),
    [image, setImage] = useState<CsvAttachment | null>(null)
  const [cellEditing, setCellEditing] = useState(false)
  const [picking, pick] = useState(false)
  const [records, showRecords] = useState(() => !!useUi.getState().preview?.shotFocus)
  const [saved, setSaved] = useState(false)
  const unsaved = cellEditing || saving || !!draft && (
    draft.type !== draft.column.type || draft.width !== defaultWidth(draft.column) ||
    draft.options !== (draft.column.options?.join('\n') ?? '')
  )
  useLayoutEffect(() => {
    if (!tab || !unsaved) return
    useUi.setState({ editingTab: entry.path })
    return () => {
      if (useUi.getState().editingTab === entry.path) useUi.setState({ editingTab: null })
    }
  }, [tab, unsaved, entry.path])
  const revision = entryRevision(entry)
  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    void host.csv
      .read(entry.path)
      .then((value) => {
        if (alive) {
          setSnapshot(value)
          setLoading(false)
        }
      })
      .catch((error) => {
        if (alive) {
          setError(String(error))
          setLoading(false)
        }
      })
    return () => {
      alive = false
    }
  }, [entry.path, revision, refresh])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const unsubscribe = host.onDirectoryChange(() => {
      clearTimeout(timer)
      timer = setTimeout(() => setRefresh((value) => value + 1), 200)
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [])
  const columns = useMemo(() => (snapshot ? csvColumns(snapshot.data, snapshot.schema) : []), [snapshot])
  const rows = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    let result = (snapshot?.data.rows ?? [])
      .map((cells, index) => ({ cells, index }))
      .filter((row) => !needle || row.cells.some((value) => value.toLocaleLowerCase().includes(needle)))
    if (sort && columns[sort.index]) {
      const field = columns[sort.index]
      result = [...result].sort((a, b) => {
        const left = a.cells[field.index] ?? '',
          right = b.cells[field.index] ?? ''
        if (!left || !right) return !left && !right ? a.index - b.index : !left ? 1 : -1
        const numeric = field.type === 'number' && Number.isFinite(Number(left)) && Number.isFinite(Number(right))
        return (
          (numeric ? Number(left) - Number(right) : left.localeCompare(right, 'zh-CN', { numeric: true })) *
            sort.direction || a.index - b.index
        )
      })
    }
    return result
  }, [snapshot, columns, query, sort])
  const attachmentRefs = useMemo(
    () => [
      ...new Set(
        rows
          .slice(0, 1000)
          .flatMap((row) =>
            columns.filter((c) => c.type === 'attachment').flatMap((c) => csvValues(row.cells[c.index] ?? ''))
          )
      ),
    ],
    [rows, columns]
  )
  useEffect(() => {
    let alive = true
    setAttachments(new Map())
    void (async () => {
      const resolved = new Map<string, CsvAttachment>()
      for (let offset = 0; alive && offset < attachmentRefs.length; offset += 500) {
        const batch = attachmentRefs.slice(offset, offset + 500)
        try {
          for (const item of await host.csv.attachments(entry.path, batch)) resolved.set(item.reference, item)
        } catch (error) {
          for (const reference of batch) resolved.set(reference, { reference, error: String(error) })
        }
        if (alive) setAttachments(new Map(resolved))
      }
    })()
    return () => {
      alive = false
    }
  }, [entry.path, attachmentRefs, refresh])

  useEffect(() => {
    if (tab) return
    const tick = () => {
      const element = box.current,
        rect = engine?.codeRect(entry.path)
      if (!element) return
      if (!rect) {
        element.style.visibility = 'hidden'
        return
      }
      element.style.visibility = 'visible'
      const parent = element.parentElement!
      const margin = parent.clientWidth < 500 ? 12 : 24,
        top = 120
      const bottom = engine!.bottomInset ? engine!.bottomInset + 85 : 24
      element.style.transform = `translate(${margin}px, ${top}px)`
      element.style.width = `${Math.max(240, parent.clientWidth - margin * 2)}px`
      element.style.height = `${Math.max(160, parent.clientHeight - top - bottom)}px`
    }
    tick()
    const unsubscribe = engine?.subscribePaint(tick)
    const element = box.current!
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        event.stopPropagation()
        engine?.wheelFromClient(event)
      }
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => {
      unsubscribe?.()
      element.removeEventListener('wheel', wheel)
    }
  }, [entry.path, tab])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || (event.target as HTMLElement)?.closest?.('.seed-composer,.cloud-menu-layer'))
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (image) setImage(null)
      else if (draft) {
        if (!saving) setDraft(null)
      } else if (box.current?.querySelector('.csv-edit-bar'))
        box.current.querySelector<HTMLButtonElement>('.csv-edit-bar button')?.click()
      else if (picking) pick(false)
      else tab ? useUi.getState().set({ preview: null }) : engine?.closeReader()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [image, draft, saving, picking])

  const openField = (column: CsvColumn) => {
    if (!snapshot || saving) return
    setSaveError('')
    setSaved(false)
    setDraft({
      column,
      type: column.type,
      width: defaultWidth(column),
      options: column.options?.join('\n') ?? '',
      revision: snapshot.revision,
    })
  }
  const saveField = async () => {
    if (!snapshot || !draft || saving || snapshot.schemaError) return
    setSaving(true)
    setSaveError('')
    try {
      if (snapshot.revision !== draft.revision) throw new Error('字段配置已更新，请关闭设置并重新打开后再修改。')
      const next = {
        name: draft.column.name,
        occurrence: draft.column.occurrence,
        type: draft.type,
        width: draft.width,
        ...(['singleSelect', 'multiSelect'].includes(draft.type)
          ? {
              options: draft.options
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : {}),
      }
      const schema: CsvSchema = {
        version: 1,
        columns: [
          ...snapshot.schema.columns.filter(
            (c) => !(c.name === next.name && (c.occurrence ?? 0) === (next.occurrence ?? 0))
          ),
          next,
        ],
      }
      const result = await host.csv.saveSchema(entry.path, schema, draft.revision)
      if (!result.ok) throw new Error(result.error)
      setSnapshot((current) => current && { ...current, schema, revision: result.revision })
      setDraft(null)
      setSaved(true)
      void engine?.refreshLoaded()
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }
  const sorted = (column: CsvColumn, direction: 1 | -1) => {
    setSort({ index: column.index, direction })
    setDraft(null)
  }

  return (
    <>
      <div className="reader-tools">
        <span title={entry.path}>{entry.name}</span>
        <button disabled={cellEditing} onClick={onRaw}>
          <Icon name="path" size={13} />
          {tr('原文')}</button>
        <button
          disabled={cellEditing}
          onClick={() => (tab ? useUi.getState().set({ preview: null }) : engine?.closeReader())}
        >
          <Icon name="back" size={14} />
          {tab ? tr('返回目录') : tr('返回画布')} <kbd>Esc</kbd>
        </button>
      </div>
      <section
        className="csv-view"
        ref={box}
        aria-label={`${entry.name} 表格视图`}
        style={{ visibility: tab ? 'visible' : 'hidden' }}
      >
        <header className="csv-toolbar">
          <span className="csv-view-label">
            <Icon name="table" size={15} />
            {tr('表格')}</span>
          <span className="csv-record-count">{snapshot?.data.rows.length ?? '—'} {' ' + tr('条记录')}</span>
          <button
            className="table-mode"
            disabled={cellEditing}
            aria-pressed={picking}
            title={tr('自由选取不同位置的文字和图片')}
            onClick={() => pick(!picking)}
          >
            <MousePointer2 size={14} />
            {tr('自由取材')}</button>
          <button
            className="table-mode"
            disabled={cellEditing}
            aria-pressed={records}
            title={tr('按需显示关联的种子与成品')}
            onClick={() => showRecords(!records)}
          >
            <Layers size={14} />
            {tr('生成记录')}</button>
          <div className="csv-toolbar-actions">
            <input
              type="search"
              disabled={cellEditing}
              aria-label={tr('搜索表格内容')}
              placeholder={tr('搜索内容…')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              className="icon-btn"
              title={tr('刷新表格与附件')}
              aria-label={tr('刷新表格与附件')}
              onClick={() => setRefresh((value) => value + 1)}
            >
              <Icon name="refresh" size={14} />
            </button>
            {desktop && !!snapshot?.data.rows.length && looksLikeTimeline(snapshot.data.headers) && (
              <button className="csv-to-agent" disabled={cellEditing} title={tr('引用整表，填入本地剪辑任务。只使用已有素材')} onClick={() => referenceEntry(entry, cutPrompt())}>{tr('剪成短片')}</button>
            )}
            {desktop && snapshot?.data.rows.length && columns.some(c => /^(?:评论|留言|评论内容|评论正文|留言内容|comments?|comment text)$/i.test(c.name.trim())) ? (
              <button className="csv-to-agent" disabled={cellEditing} title={tr('引用整表并填入可编辑的选题和分镜任务')} onClick={() => referenceEntry(entry, existingCommentsPrompt)}>{tr('策划选题')}</button>
            ) : null}
            {desktop && (
              <button className="csv-to-agent" onClick={() => referenceEntry(entry)}>
                <Icon name="spark" size={14} />
                {tr('引用整表')}</button>
            )}
          </div>
        </header>
        {error ? (
          <div className="csv-empty" role="alert">
            <strong>{tr('暂时无法显示表格')}</strong>
            <p>{error}</p>
            <button onClick={onRaw}>{tr('查看原文')}</button>
          </div>
        ) : !snapshot ? (
          <div className="csv-empty">{tr('正在读取表格…')}</div>
        ) : !columns.length ? (
          <div className="csv-empty">
            <Icon name="table" size={28} />
            <strong>{tr('这是一张空表格')}</strong>
            <p>{desktop ? tr('让 Agent 写入表头和内容，保存后会自动显示。') : tr('上传包含表头与数据的 CSV 文件即可预览。')}</p>
            {desktop && <button onClick={() => referenceEntry(entry)}>{tr('交给 Agent')}</button>}
          </div>
        ) : (
          <CsvGrid
            key={entry.path}
            entry={entry}
            snapshot={snapshot}
            refresh={refresh}
            picking={picking}
            records={records}
            columns={columns}
            rows={rows}
            query={query}
            sort={sort}
            openField={openField}
            attachments={attachments}
            onImage={setImage}
            onEditing={setCellEditing}
            onSave={(updated) => {
              setSnapshot(updated)
              setRefresh((n) => n + 1)
              setSaved(false)
            }}
          />
        )}
        <footer className="csv-footer">
          <span>
            {cellEditing
              ? tr('Enter 保存 · Shift + Enter 换行 · Tab 下一格 · Esc 取消')
              : loading
                ? tr('正在同步…')
                : query
                  ? `匹配 ${rows.length} / ${snapshot?.data.rows.length ?? 0} 条`
                  : saved
                    ? tr('字段设置已保存')
                    : !snapshot?.contentRevision || snapshot.data.warning
                      ? tr('只读 · 需要 UTF-8 编码且列数一致')
                      : picking
                        ? tr('点击素材切换文字与参考图 · Esc 退出取材')
                        : tr('双击编辑 · 点击行号选择 · Shift 连选')}
            {rows.length > 1000 ? ' · 当前显示前 1000 条，请搜索缩小范围' : ''}
          </span>
          {sort && (
            <button disabled={cellEditing} onClick={() => setSort(null)}>
              {tr('恢复文件顺序')}</button>
          )}
        </footer>
        {(snapshot?.schemaError || snapshot?.data.warning) && (
          <div className="csv-warning" role="status">
            {snapshot.schemaError ?? snapshot.data.warning}
          </div>
        )}
        {draft && (
          <>
            <button
              className="csv-settings-scrim"
              aria-label={tr('关闭字段设置')}
              disabled={saving}
              onClick={() => setDraft(null)}
            />
            <aside className="csv-field-settings" aria-label={tr('字段设置')}>
              <header>
                <strong>{draft.column.label}</strong>
                <button
                  className="icon-btn"
                  aria-label="关闭字段设置面板"
                  disabled={saving}
                  onClick={() => setDraft(null)}
                >
                  <Icon name="close" size={14} />
                </button>
              </header>
              <label>
                字段类型
                <select
                  aria-label="字段类型"
                  value={draft.type}
                  disabled={saving || !!snapshot?.schemaError}
                  onChange={(e) => setDraft({ ...draft, type: e.target.value as CsvFieldType })}
                >
                  {Object.entries(CSV_FIELD_LABELS).map(([type, label]) => (
                    <option key={type} value={type}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                列宽
                <input
                  aria-label="表格列宽"
                  type="number"
                  min={90}
                  max={800}
                  value={draft.width}
                  disabled={saving}
                  onChange={(e) => setDraft({ ...draft, width: Number(e.target.value) })}
                />
              </label>
              {['singleSelect', 'multiSelect'].includes(draft.type) && (
                <label>
                  选项 · 每行一个
                  <textarea
                    aria-label="字段选项"
                    rows={4}
                    value={draft.options}
                    disabled={saving}
                    onChange={(e) => setDraft({ ...draft, options: e.target.value })}
                  />
                </label>
              )}
              {draft.type === 'multiSelect' && <p>多个值用 | 分隔，也支持 JSON 字符串数组。</p>}
              {draft.type === 'attachment' && (
                <p>
                  相对于 CSV 的图片路径，如 images/镜头01.png。多个附件用 | 分隔，也支持 JSON
                  字符串数组。图片须在当前素材库内。
                </p>
              )}
              <div className="csv-sort-actions">
                <button onClick={() => sorted(draft.column, 1)} disabled={saving}>
                  升序 ↑
                </button>
                <button onClick={() => sorted(draft.column, -1)} disabled={saving}>
                  降序 ↓
                </button>
              </div>
              {(saveError || snapshot?.schemaError) && (
                <p className="csv-setting-error" role="alert">
                  {saveError || snapshot?.schemaError}
                </p>
              )}
              <button
                className="primary csv-save-field"
                disabled={saving || !!snapshot?.schemaError}
                onClick={() => void saveField()}
              >
                {saving ? tr('保存中…') : '保存字段设置'}
              </button>
              <small>设置保存到同名 .schema.json，CSV 内容保持原样。</small>
            </aside>
          </>
        )}
        {image?.url && (
          <div className="csv-image-viewer" role="dialog" aria-label="附件图片预览" onClick={() => setImage(null)}>
            <button className="icon-btn" aria-label="关闭附件预览" onClick={() => setImage(null)}>
              <Icon name="close" size={18} />
            </button>
            <img src={image.url} alt={image.reference} onClick={(event) => event.stopPropagation()} />
            <span>{image.reference}</span>
          </div>
        )}
      </section>
    </>
  )
}
