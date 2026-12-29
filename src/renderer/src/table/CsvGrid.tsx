import { useT } from '../preferences/i18n'
import { shotIndex } from '@core/shotLinks'
import { ShotResult, useShotVersions } from './ShotResults'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ClipboardEvent } from 'react'
import { Check, Plus, X } from 'lucide-react'
import {
  csvDelimiter,
  parseCsv,
  CSV_FIELD_LABELS,
  CSV_FIELD_SYMBOLS,
  type CsvAttachment,
  type CsvColumn,
  type CsvSnapshot,
} from '@core/csvTable'
import { clipboardRows, patchCsv, type CsvEdit } from '@core/csvEdit'
import { material, type Material, type ShotRow } from '@core/storyboard'
import type { Entry } from '@core/types'
import { host } from '../sources/runtime'
import { useUi } from '../ui/store'
import { Icon } from '../ui/Icon'
import { engine } from '../App'
import { CellChoices } from './CellChoices'
import { dirOf } from '../ui/ops'
import { ShotActions } from './ShotActions'
import { Cell, defaultWidth } from './Cells'

type Point = { row: number; column: number }
type Edit = Point & { value: string; snapshot: CsvSnapshot; block?: string[][] }
export function CsvGrid({
  entry,
  snapshot,
  refresh,
  picking,
  records,
  columns,
  rows,
  query,
  sort,
  openField,
  attachments,
  onImage,
  onEditing,
  onSave,
}: {
  entry: Entry
  snapshot: CsvSnapshot
  refresh: number
  picking: boolean
  records: boolean
  columns: CsvColumn[]
  rows: ShotRow[]
  query: string
  sort: { index: number; direction: number } | null
  openField: (column: CsvColumn) => void
  attachments: Map<string, CsvAttachment>
  onImage: (image: CsvAttachment) => void
  onEditing: (v: boolean) => void
  onSave: (snapshot: CsvSnapshot) => void
}) {
  const tr = useT()
  const [selection, select] = useState<{ revision?: string; query: string; ids: Set<number> }>({
    ids: new Set(),
    query: '',
  })
  const [editing, edit] = useState<Edit>()
  const [busy, setBusy] = useState(false)
  const hasEdit = !!editing
  useEffect(() => {
    onEditing(hasEdit)
    return () => onEditing(false)
  }, [hasEdit, onEditing])
  const writing = useRef(false)
  const [message, report] = useState('')
  useEffect(() => {
    if (message !== '已保存') return
    const timer = setTimeout(() => report(''), 1700)
    return () => clearTimeout(timer)
  }, [message])
  const body = useRef<HTMLDivElement>(null)
  const revision = snapshot.contentRevision
  const selected = selection.revision === revision && selection.query === query ? selection.ids : new Set<number>()
  const anchor = useRef<number | undefined>(undefined)
  const index = useMemo(() => shotIndex(columns, snapshot.data.rows, revision), [columns, snapshot.data.rows, revision])
  const { versions, detached, error } = useShotVersions(entry, index, refresh, records)
  const [target] = useState(() => { const focus = useUi.getState().preview?.shotFocus; return focus?.link ? focus : undefined })
  const initial = useRef(false)
  const targets = target ? index.resolve(target.link) : []
  const rowTarget = targets[0] ?? -1
  // Keep all cells unless the user explicitly chooses a column mapping.
  const [preset, setPreset] = useState(false)
  const [linked, link] = useState(false)
  const [picks, setPicks] = useState<Material[]>([])
  useEffect(() => {
    setPicks([])
  }, [revision, picking])
  const coordinates = useMemo(() => new Set(picks.map((p) => p.row + '-' + p.column)), [picks])
  function toggleCell(row: number, c: CsvColumn, value: string) {
    if (!value?.trim()) return
    const found = picks.find((p) => p.row === row && p.column === c.index)
    if (found) setPicks(picks.filter((p) => p !== found))
    else if (picks.length < 200) setPicks([...picks, material(row, c, value)])
    else report('一次最多选取 200 个单元格')
  }
  useEffect(() => {
    if (initial.current || !target) return
    initial.current = true
    if (rowTarget < 0) {
      report('已打开来源表格。原内容发生变化，无法确认具体位置。')
      return
    }
    select({ revision, query, ids: new Set(targets) })
    anchor.current = rowTarget
    focus(rowTarget, target.link && 'cells' in target.link ? target.link.cells[0][1] : 0)
  }, [target, revision, query, rowTarget])
  const showVersions = records && versions.size > 0
  const ready = [...versions.values()].filter((list) => list.some((v) => v.result)).length
  const visible = rows.slice(0, 1000)
  if (rowTarget >= 0 && selected.has(rowTarget) && !visible.some((r) => r.index === rowTarget)) {
    const targetRow = rows.find((r) => r.index === rowTarget)
    if (targetRow) visible.push(targetRow)
  }
  const chosen = picking ? [] : visible.filter((r) => selected.has(r.index))
  const writable = !!revision && !snapshot.data.warning
  const inOrder = !sort && !query.trim()
  const appendable = writable && inOrder && rows.length < 1000
  const editingNew = editing && editing.row === snapshot.data.rows.length
  if (editingNew) visible.push({ index: editing.row, cells: [] })
  const appendCount =
    editing?.block && !sort && !query ? Math.min(1000, editing.row + editing.block.length) - visible.length : 0
  for (let n = 0; n < appendCount; n++) visible.push({ index: visible.length, cells: [] })
  function focus(row: number, column: number) {
    requestAnimationFrame(() =>
      body.current?.querySelector<HTMLElement>('[data-cell="' + row + '-' + column + '"]')?.focus()
    )
  }
  function toggle(row: number, shift: boolean) {
    const ids = new Set(selected)
    const from = visible.findIndex((r) => r.index === anchor.current),
      to = visible.findIndex((r) => r.index === row)
    if (shift && from >= 0 && selected.size) {
      for (const r of visible.slice(Math.min(from, to), Math.max(from, to) + 1)) ids.add(r.index)
    } else {
      if (ids.has(row)) ids.delete(row)
      else ids.add(row)
      anchor.current = row
    }
    select({ revision, query, ids })
  }
  const clear = () => select({ revision, query, ids: new Set() })
  function begin(row: number, column: number, block?: string[][]) {
    if (picking || !writable || writing.current || editing) return
    const value = snapshot.data.rows[row]?.[column] ?? ''
    edit({ row, column, snapshot, value, block })
    report('')
  }
  function cancel() {
    if (writing.current) return
    if (editing) focus(editing.row, editing.column)
    edit(undefined)
    report('')
  }
  async function save(next?: Point) {
    if (!editing || writing.current || !editing.snapshot.contentRevision) return
    const { row, column, value, block, snapshot: before } = editing
    if (!block && value === before.data.rows[row]?.[column]) {
      edit(undefined)
      report('')
      focus(next?.row ?? row, next?.column ?? column)
      return
    }
    const change: CsvEdit = { row, column, values: block ?? [[value]] }
    writing.current = true
    setBusy(true)
    report('')
    try {
      if (!revision || before.contentRevision !== revision)
        throw Error('表格已更新，未覆盖新内容。请复制修改后取消编辑。')
      const text = patchCsv(entry.path, before.text, change)
      const contentRevision = await host.csv.edit(entry.path, change, revision)
      const updated = { ...snapshot, contentRevision, text, data: parseCsv(text, csvDelimiter(entry.name)) }
      onSave(updated)
      edit(undefined)
      select({ revision: contentRevision, query, ids: selected })
      report('已保存')
      useUi.getState().set({ refresh: useUi.getState().refresh + 1 })
      void engine?.refreshLoaded()
      focus(next?.row ?? row, next?.column ?? column)
    } catch (e) {
      report((e as Error).message.replace(/^Error invoking remote method .*?: (?:Error: )?/, '') || '保存失败')
    } finally {
      writing.current = false
      setBusy(false)
    }
  }
  function navigate(event: KeyboardEvent, row: number, column: number) {
    if (event.target !== event.currentTarget || event.nativeEvent.isComposing) return
    const at = visible.findIndex((r) => r.index === row)
    if (picking && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      toggleCell(row, columns[column], snapshot.data.rows[row]?.[column])
      return
    }
    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault()
      begin(row, column)
      return
    }
    const move = (
      { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, number[]>
    )[event.key]
    if (move) {
      event.preventDefault()
      const target = visible[at + move[0]]
      if (target && columns[column + move[1]]) focus(target.index, column + move[1])
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 'c' && !window.getSelection()?.toString()) {
      event.preventDefault()
      void host.copyText(snapshot.data.rows[row]?.[column] ?? '').catch(() => report(tr('复制失败')))
    }
  }
  function paste(e: ClipboardEvent, row: number, column: number) {
    if (e.target !== e.currentTarget || editing || !writable) return
    const text = e.clipboardData.getData('text/plain')
    if (!text) return
    e.preventDefault()
    try {
      const block = clipboardRows(text)
      if (block.length > 1 && !inOrder) throw Error('多行粘贴前请取消搜索和排序')
      if (block.length > 1000 || block.length * block[0].length > 20000 || column + block[0].length > columns.length)
        throw Error('粘贴区域过大或超出表格列数')
      begin(row, column, block)
    } catch (e) {
      report((e as Error).message)
    }
  }
  const stale = !!editing && editing.snapshot.contentRevision !== revision
  const active = editing && columns[editing.column]
  return (
    <>
      {editing && (
        <div className="csv-edit-bar">
          <span>
            {editing.block
              ? '将写入 ' + editing.block.length + ' 行 × ' + editing.block[0].length + ' 列'
              : '第 ' + (editing.row + 1) + ' 行 · ' + active?.label}
          </span>
          <button disabled={busy} onClick={cancel}>
            <X />
            {tr('取消')}</button>
          <button disabled={busy || stale} className="shot-primary" onClick={() => save()}>
            <Check />
            {busy ? tr('保存中…') : editing.block ? '确认粘贴' : '保存'}
          </button>
        </div>
      )}
      {editing && !busy && !editing.block && active && (
        <CellChoices
          column={active}
          value={editing.value}
          dir={dirOf(entry.path)}
          change={(value) => edit({ ...editing, value })}
        />
      )}
      {picking && !picks.length && (
        <div className="csv-feedback">依次点选任意文字和图片，跨行组合为一份创作素材。再次点击取消选取，Esc 退出。</div>
      )}
      {!editing && (picking ? !!picks.length : !!chosen.length) && (
        <ShotActions
          key={JSON.stringify([revision, picking, chosen.map((r) => r.index)])}
          rows={picking ? [] : chosen}
          picks={picking ? picks : undefined}
          setPicks={setPicks}
          preset={preset}
          setPreset={setPreset}
          attachments={attachments}
          linked={linked}
          link={link}
          entry={entry}
          columns={columns}
          revision={revision}
          index={index}
          clear={picking ? () => setPicks([]) : clear}
        />
      )}
      {stale && editing && !editing.block && (
        <textarea className="csv-recovery" aria-label="未保存的内容" readOnly value={editing.value} />
      )}
      {(message || stale) && (
        <div className="csv-feedback" role={message === '已保存' && !stale ? 'status' : 'alert'}>
          {stale ? '源文件已更新，未覆盖新内容。请复制修改后取消编辑。' : message}
        </div>
      )}
      {records && !error && !versions.size && !detached && (
        <div className="csv-feedback">还没有关联记录。添加节点时勾选「关联原表」即可在这里查看。</div>
      )}
      {records && error && (
        <div className="csv-feedback" role="alert">
          无法读取同目录的生成记录，请刷新。
        </div>
      )}
      {records && !!detached && <div className="csv-feedback">{detached} 个节点的来源已变化，未匹配到当前行。</div>}
      <div className={'csv-scroll' + (picking ? ' is-picking' : '')} ref={body}>
        <table
          style={{
            width: 48 + (showVersions ? 184 : 0) + columns.reduce((width, column) => width + defaultWidth(column), 0),
          }}
        >
          <colgroup>
            <col style={{ width: 48 }} />
            {showVersions && <col style={{ width: 184 }} />}
            {columns.map((c) => (
              <col key={c.index} style={{ width: defaultWidth(c) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="csv-row-number">
                <button
                  aria-label="选择当前可见行"
                  disabled={picking || !!editing || !visible.length}
                  aria-pressed={!!visible.length && chosen.length === visible.length}
                  onClick={() =>
                    chosen.length === visible.length
                      ? clear()
                      : select({ revision, query, ids: new Set(visible.map((r) => r.index)) })
                  }
                >
                  {chosen.length ? <Check size={14} /> : '#'}
                </button>
              </th>
              {showVersions && (
                <th scope="col" title="同目录的节点自动同步，有成品的行数 / 全表行数">
                  <div className="shot-heading">
                    {tr('生成记录')}<span>
                      {ready} / {snapshot.data.rows.length} 有成品
                    </span>
                  </div>
                </th>
              )}
              {columns.map((c) => (
                <th key={c.index} scope="col">
                  <button
                    disabled={!!editing}
                    aria-label={'设置字段 ' + c.label}
                    title={c.label + ' · ' + CSV_FIELD_LABELS[c.type] + (c.inferred ? '（自动识别）' : '')}
                    onClick={() => openField(c)}
                  >
                    <span className={'csv-field-symbol ' + c.type}>{CSV_FIELD_SYMBOLS[c.type]}</span>
                    <span>{c.label}</span>
                    {sort?.index === c.index && <span>{sort.direction === 1 ? '↑' : '↓'}</span>}
                    <Icon name="down" size={12} />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map(({ index: row, cells }, at) => (
              <tr key={row} aria-selected={!picking && selected.has(row)}>
                <th className="csv-row-number" scope="row">
                  <button
                    aria-pressed={!picking && selected.has(row)}
                    disabled={!!editing || picking}
                    aria-label={'选择第 ' + (row + 1) + ' 行'}
                    title="选择记录，按住 Shift 连选"
                    onClick={(e) => toggle(row, e.shiftKey)}
                  >
                    {!picking && selected.has(row) ? <Check size={14} /> : row + 1}
                  </button>
                </th>
                {showVersions && (
                  <ShotResult
                    list={versions.get(row)}
                    disabled={!!editing}
                    focus={targets.includes(row) ? target?.seedId : undefined}
                  />
                )}
                {columns.map((c) => {
                  const col = c.index
                  const editingHere = editing?.row === row && editing.column === col
                  const pending = editing?.block?.[row - editing.row]?.[col - editing.column]
                  return (
                    <td
                      key={col}
                      data-cell={row + '-' + col}
                      tabIndex={0}
                      aria-selected={picking ? coordinates.has(row + '-' + col) : undefined}
                      data-source={
                        (records &&
                          !picking &&
                          selected.has(row) &&
                          targets.includes(row) &&
                          target &&
                          'cells' in target.link &&
                          target.link.cells.some(([r, c]) => r === row && c === col)) ||
                        undefined
                      }
                      onClickCapture={(e) => {
                        if (picking) {
                          e.preventDefault()
                          e.stopPropagation()
                          toggleCell(row, c, cells[col])
                        }
                      }}
                      className={
                        'csv-cell ' +
                        c.type +
                        (editingHere ? ' is-editing' : '') +
                        (pending !== undefined ? ' is-paste' : '')
                      }
                      onDoubleClick={(e) => {
                        if (!(e.target as HTMLElement).closest('button')) begin(row, col)
                      }}
                      onKeyDown={(e) => navigate(e, row, col)}
                      onPaste={(e) => paste(e, row, col)}
                    >
                      {editingHere && !editing.block ? (
                        <textarea
                          autoFocus
                          aria-label={tr('编辑') + ' ' + c.label}
                          value={editing.value}
                          rows={Math.max(2, Math.min(7, editing.value.split('\n').length + 1))}
                          readOnly={busy}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => edit({ ...editing, value: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing) return
                            if (e.key === 'Escape') {
                              e.preventDefault()
                              cancel()
                            } else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                              e.preventDefault()
                              const next =
                                e.key === 'Tab'
                                  ? { row, column: col + (e.shiftKey ? -1 : 1) }
                                  : { row: visible[at + 1]?.index ?? row, column: col }
                              void save(columns[next.column] ? next : undefined)
                            }
                          }}
                        />
                      ) : pending !== undefined ? (
                        <span className="csv-text-value">{pending}</span>
                      ) : (
                        <>
                          <Cell value={cells[col] ?? ''} column={c} attachments={attachments} onImage={onImage} />
                          {!picking && writable && c.type === 'attachment' && !editing && (
                            <button
                              className="csv-pick"
                              aria-label={'编辑第 ' + (row + 1) + ' 行图片'}
                              onClick={() => begin(row, col)}
                            >
                              <Plus size={13} />
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {appendable && !picking && !editing && (
          <button className="csv-add-row" onClick={() => begin(rows.length, 0)}>
            <Plus size={15} />
            添加一行
          </button>
        )}
        {!visible.length && (
          <div className="csv-empty">{query ? '没有找到匹配的记录' : '暂无记录，表头已准备好。'}</div>
        )}
      </div>
    </>
  )
}
