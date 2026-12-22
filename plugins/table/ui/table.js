const $ = (id) => document.getElementById(id)
const grid = $('grid'), rowsBox = $('rows'), head = $('head'), keys = $('keys')
const NUMBER = 52, HEAD = 36, MADE = 132, mac = /Mac/.test(navigator.platform)

let target, readonly = false
let doc, saved, rows = [], columns = [], revision, utf8 = true, broken = '', schema = { version: 1, columns: [] }
let book = newBook(''), view = book.list[0], find = ''
let order = [], cols = [], lefts = [], H = 36, pinned = 0, bands = [], tops = [], height = 0
let at = { r: 0, c: 0 }, from = { r: 0, c: 0 }, editing = null, shown = false
const checked = new Set()
let picks = [], undo = [], redo = [], record = null
let siblings = [], made = new Map(), index, remember = false, waitingFocus = null
let merged = false, saving = null, stale = false, timer, status = '', trouble = null, started = false
const nodes = new Map()

/** Fields that are in the file. Links from other tables and formulas come after them. */
const real = () => columns.filter((c) => !c.virtual).length
const isGrid = () => view.kind === 'grid'
const locked = () => readonly || !utf8 || !!trouble
const say = (error, kind = 'bad') => bohu.ui.toast(String(error?.message ?? error).slice(0, 300), kind)
const browse = (url) => void bohu.ui.browse(url.trim()).catch(say)
const button = (name, label, onclick, props = {}) => el('button', { type: 'button', onclick, ...props }, name && icon(name), label && el('span', { textContent: t(label) }))
const iconOnly = (name, label, onclick, props = {}) => button(name, '', onclick, { title: t(label), 'aria-label': t(label), ...props })

// ---------------------------------------------------------------- reading and saving
async function read(keep) {
  const known = revision, busy = () => doc !== saved || saving || editing
  const file = await bohu.files.read()
  if (keep && file.revision === revision) return
  // Something was typed or saved while this was on its way, so it may already be old.
  if (keep && !trouble && (revision !== known || busy())) { stale = true; return }
  revision = file.revision; utf8 = file.utf8; trouble = null; broken = ''
  try { doc = saved = Csv.openCsv(target.name, file.text) } catch (error) { broken = error.message; doc = null; return }
  undo = []; redo = []; status = ''
  if (!keep) {
    schema = await bohu.files.read('project:' + target.path + '.schema.json').then(({ text }) => {
      const value = JSON.parse(text)
      return { version: 1, columns: value.columns.filter((c) => typeof c.name === 'string' && Object.hasOwn(Csv.CSV_FIELD_LABELS, c.type)) }
    }).catch(() => schema)
    book = await loadBook(target.path, Csv.csvData(doc).headers, t('表格'))
    view = book.list.find((v) => v.id === book.active)
  }
  checked.clear(); picks = []
  settle(true)
}
/** Take the document as the truth again. Types stay as they were unless asked, so columns do not change under the cursor. */
function settle(fresh) {
  const data = Csv.csvData(doc), before = new Map(columns.map((c) => [keyOf(c), c.type]))
  rows = data.rows
  columns = Csv.csvColumns(data, schema)
  for (const c of columns) {
    const type = book.types[keyOf(c)] ?? (fresh || !c.inferred ? undefined : before.get(keyOf(c)))
    if (type && type !== c.type) { c.type = type; c.options = undefined }
    if (/Select$/.test(c.type)) c.options = [...new Set([...(c.options ?? []), ...rows.flatMap((r) => c.type === 'multiSelect' ? Csv.csvValues(r[c.index]) : r[c.index] ? [r[c.index]] : [])])]
    c.always = true
    if (c.type === 'link') c.file = fileOf(c, rows) ?? book.links[keyOf(c)]
  }
  for (const b of book.backs) columns.push({ name: b.name, label: b.name, index: columns.length, type: 'link', back: b, file: b.file, virtual: true, always: true })
  for (const f of book.formulas) columns.push({ virtual: true, name: f.name, label: f.name, index: columns.length, type: before.get('=' + f.id) ?? 'text', formula: f, always: true })
  compute()
  layout()
  sift()
  relate()
}
function layout() {
  cols = inOrder(columns, view.order).filter((c) => !view.hidden.includes(keyOf(c)))
  const size = view.height ?? fitHeight(cols, rows)
  H = heights[size]
  for (const c of cols) c.size = view.widths[keyOf(c)] ?? c.width ?? (c.fit ??= fitWidth(c, rows, Math.floor((H - 12) / 20)))
  lefts = [NUMBER]
  for (const c of cols) lefts.push(lefts.at(-1) + c.size)
  // Frozen fields may not take more than half of the space.
  pinned = Math.min(view.frozen ?? 1, cols.length - 1)
  while (pinned > 0 && lefts[pinned] > Math.max(NUMBER, innerWidth * .55)) pinned--
  at.c = Math.min(at.c, Math.max(0, cols.length - 1)); from.c = Math.min(from.c, Math.max(0, cols.length - 1))
}
function sift(top) {
  const before = order.join()
  order = arrange(rows, columns, view, find, plainText)
  group()
  if (top && order.join() !== before) at.r = grid.scrollTop = 0
  at.r = Math.max(0, Math.min(at.r, order.length - 1)); from = { ...at }
  redraw()
}
/** Splits the order into bands. Folded ones keep their count and leave the list. */
function group() {
  bands = []
  const c = isGrid() && columns.find((o) => keyOf(o) === view.group)
  if (c) {
    const found = new Map(), of = (r) => c.type === 'checkbox' ? Csv.isChecked(rows[r][c.index]) ? '✓' : '✗' : rows[r][c.index].trim()
    for (const r of order) { const v = of(r); if (!found.has(v)) found.set(v, []); found.get(v).push(r) }
    // The direction of a sort on this field applies to the bands themselves.
    const down = view.sorts.find((s) => s.column === view.group)?.down
    const sorted = [...found].sort(([a], [b]) => !a || !b ? (a ? -1 : 1) : (/Select$/.test(c.type) ? c.options.indexOf(a) - c.options.indexOf(b) : compare(a, b, c.type)) * (down ? -1 : 1))
    order = []
    for (const [value, list] of sorted) { const folded = view.folded.includes(value); bands.push({ value, field: c, folded, start: order.length, count: list.length }); if (!folded) order.push(...list) }
  }
  measure()
}
const BAND = 40
function measure() {
  tops = []; height = 0
  let next = 0
  const open = (r) => { while (next < bands.length && bands[next].start <= r) { bands[next].top = height; height += BAND; next++ } }
  for (let r = 0; r < order.length; r++) { open(r); tops.push(height); height += H }
  open(Infinity)
}
/** The record at a height inside the grid, or the nearest one below a band. */
function rowAt(y) { let a = 0, b = order.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (tops[m] <= y) a = m; else b = m - 1 } return Math.max(0, a) }
const headersNow = () => columns.filter((c) => !c.virtual).map((c) => c.name)
const remembered = () => { if (doc && columns.length) storeBook(target.path, headersNow(), book, async () => {
  await newSettings(); say('视图设置在别处改过，已载入最新的', 'ok')
}) }
async function newSettings() {
  if (!started || !doc) return
  book = await loadBook(target.path, headersNow(), t('表格')); view = book.list.find((v) => v.id === book.active)
  settle()
}
// ---- Ways to turn rows into drafts. Other plugins can offer their own.
let presets = []
async function loadPresets() {
  const list = await bohu.presets.list().catch(() => [])
  for (const p of list) if (p.problem) console.warn(p.plugin, p.problem)
  presets = list.filter((p) => p.value)
  if (!$('dock').hidden) dock()
}
/** Presets this table can use. One that was picked stays, even when a field it wants was renamed. */
const presetsHere = () => presets.filter((p) => p.id === book.preset || Csv.presetFits(p.value, headersNow()))
const presetNow = () => book.preset === 'all' ? undefined : presets.find((p) => p.id === book.preset) ?? (book.preset ? undefined : presetsHere().find((p) => p.value.default))


function changed(next, note) {
  undo.push({ doc, checked: [...checked] })
  if (undo.length > 200) undo.shift()
  redo = []
  doc = next
  if (note) status = note
  later()
}
function later() {
  status = '正在保存…'
  bohu.ui.dirty(true)
  clearTimeout(timer)
  timer = setTimeout(() => void flush().catch(() => {}), 300)
  foot()
}
/** Writes what is on screen. Resolves once the file holds it. */
async function flush() {
  clearTimeout(timer)
  while (saving) await saving
  if (trouble) throw Error(trouble.text)
  // Undoing may lead back to what the file already holds.
  if (doc === saved) { if (status === '正在保存…') { status = '已保存'; void bohu.ui.dirty(false); foot() } return }
  const writing = doc
  saving = (async () => {
    try {
      revision = (await bohu.files.write('', Csv.csvText(writing), revision)).revision
      saved = writing
      if (doc === saved) { status = merged ? '已保存，并合并了别处的修改' : '已保存'; merged = false; void bohu.ui.dirty(false) }
      relate()
      if (stale && doc === saved) setTimeout(refresh)
    } catch (error) {
      if (!/别处修改/.test(error.message)) { fail('保存失败：' + error.message, false); throw error }
      if (!await merge()) { fail('文件在别处被修改，并且和这里的修改有冲突。', true); throw error }
    }
  })()
  try { await saving } finally { saving = null; foot() }
  if (doc !== saved) return flush()
}
/** Repeat this side's cell edits on the newer file, when they still apply to the same cells. */
async function merge() {
  const file = await bohu.files.read()
  let fresh
  try { fresh = Csv.openCsv(target.name, file.text) } catch { return false }
  const base = Csv.csvData(saved), mine = Csv.csvData(doc), theirs = Csv.csvData(fresh)
  if (!file.utf8 || JSON.stringify(base.headers) !== JSON.stringify(theirs.headers) || JSON.stringify(base.headers) !== JSON.stringify(mine.headers) || base.rows.length !== mine.rows.length) return false
  const cells = []
  for (const [row, line] of mine.rows.entries()) for (const [column, value] of line.entries()) {
    if (value === base.rows[row][column]) continue
    const other = theirs.rows[row]
    if (!other || other[column] !== base.rows[row][column] || (column && other[0] !== base.rows[row][0])) return false
    cells.push({ row, column, value })
  }
  revision = file.revision; saved = fresh; undo = []; redo = []
  doc = cells.length ? Csv.setCells(fresh, cells) : fresh
  settle()
  merged = cells.length > 0
  if (!merged) { status = '已保存'; void bohu.ui.dirty(false) }
  return true
}
function fail(text, conflict) { trouble = { text, conflict }; status = ''; notice(); bar() }
function notice() {
  const box = $('note')
  box.replaceChildren()
  if (trouble) {
    box.append(el('span', { textContent: trouble.text }))
    if (trouble.conflict) box.append(button('', '复制我的版本', () => void bohu.ui.copy(Csv.copyRows([Csv.csvData(doc).headers, ...rows])).then(() => say('已复制所选内容', 'ok'))),
      button('', '载入最新内容', () => { bohu.ui.dirty(false); revision = ''; void read(true).then(redraw) }))
    else box.append(button('', '重试', () => { trouble = null; notice(); bar(); void flush().catch(() => {}) }))
  } else if (doc && !utf8 && !readonly) box.append(el('span', { textContent: t('这个文件不是 UTF-8 编码，目前只能查看。') }), button('', '转为 UTF-8', () => {
    utf8 = true
    // Spreadsheet programs recognize the encoding by this mark.
    changed({ ...doc, bom: '﻿' }); redraw(); notice()
  }))
  box.hidden = !box.childNodes.length
}

/** @param cells [{ row, column, value }] with positions in the file */
function edit(cells) {
  if (locked()) return trouble ? undefined : say('这个文件目前只能查看')
  // A field that shows links from another table is changed over there.
  for (const { row, column, value } of cells) if (columns[column]?.back && rows[row] && rows[row][column] !== value) editBack(row, columns[column], value)
  const mine = cells.filter(({ column }) => !columns[column]?.virtual), real = mine.filter(({ row, column, value }) => rows[row]?.[column] !== value)
  if (!mine.length && cells.length && !cells.some(({ column }) => columns[column]?.back)) return say('公式由表格计算，不能直接修改')
  if (!real.length) return
  const renamed = keysBefore(real)
  try { changed(Csv.setCells(doc, real)) } catch (error) { return say(error) }
  const touched = new Set()
  for (const { row, column, value } of real) { rows[row][column] = value; touched.add(columns[column]); nodes.get(row)?.remove(); nodes.delete(row) }
  let retyped = false
  for (const c of touched) {
    if (c.options) for (const { column, value } of real) if (column === c.index) for (const v of c.type === 'multiSelect' ? Csv.csvValues(value) : value ? [value] : []) if (!c.options.includes(v)) c.options.push(v)
    // Content decides, but only between plain kinds. A list of labels stays one.
    if (!c.inferred || book.types[keyOf(c)] || /Select$|attachment/.test(c.type)) continue
    const type = Csv.csvColumns({ headers: [c.name], rows: rows.map((r) => [r[c.index]]) }, { version: 1, columns: [] })[0].type
    if (type !== c.type && !/Select$/.test(type)) { c.type = type; delete c.fit; retyped = true }
  }
  followNames(renamed)
  if (book.formulas.length || book.backs.length) { if (compute()) retyped = true; for (const n of nodes.values()) n.remove(); nodes.clear() } else { own = undefined; resolved.clear() }
  if (retyped) { layout(); redraw() } else if (isGrid()) render(); else drawCards()
  if (record !== null) panel()
}
function step(back) {
  finish(true)
  const [source, other] = back ? [undo, redo] : [redo, undo], entry = source.at(-1)
  if (!entry || locked()) return
  // A change in another file is still on its way there. It has to arrive before it can be taken back.
  if (entry.pending) return void entry.pending.then(() => step(back))
  source.pop()
  other.push({ doc, checked: [...checked], others: entry.others?.map(({ path, cells, before }) => ({ path, cells: before, before: cells })) })
  for (const o of entry.others ?? []) void otherCells(o.path, (table) => o.before.filter((b, i) => table.rows[b.row]?.[b.column] === o.cells[i].value)).catch(say)
  const same = doc === entry.doc
  doc = entry.doc
  checked.clear(); for (const r of entry.checked) if (r < doc.lines.length) checked.add(r)
  picks = []
  if (same) return bar()
  settle(); later(); bar()
  if (record !== null) { if (record >= rows.length) record = null; panel() }
}
const blank = (row) => columns.map((c) => row !== undefined && isGrid() && keyOf(c) === view.group ? rows[row][c.index] : '')
const shift = (list, map) => list.map(map).filter((r) => r >= 0)
function addRows(index, values, position = order.length) {
  if (locked()) return
  finish(true)
  changed(Csv.insertRows(doc, index, values))
  const n = values.length, move = (r) => r >= index ? r + n : r
  const marks = [...checked].map(move); checked.clear(); marks.forEach((r) => checked.add(r))
  picks = picks.map((p) => ({ ...p, row: move(p.row) }))
  const next = order.map(move)
  next.splice(position, 0, ...values.map((_, i) => index + i))
  settle()
  // New rows stay where they were made, even when a filter would hide them. Bands place them by their value.
  if (!view.group) { order = next; measure() }
  redraw()
  // A card has no room to type in, so a new one opens as a record.
  if (isGrid()) go(Math.max(0, order.indexOf(index)), 0)
  else if (n === 1) { record = index; panel(); $('record').querySelector('[data-field]')?.focus() }
}
function removeRows(list) {
  if (locked() || !list.length) return
  finish(true)
  const gone = [...new Set(list)].sort((a, b) => a - b), map = (r) => gone.includes(r) ? -1 : r - gone.filter((g) => g < r).length
  changed(Csv.removeRows(doc, gone))
  const next = shift(order, map)
  checked.clear(); picks = []
  if (record !== null) record = null
  settle()
  if (!view.group) { order = next; measure() }
  at.r = Math.max(0, Math.min(at.r, order.length - 1)); from = { ...at }
  redraw(); panel()
}
/** Columns are remembered by name, so settings move along when the header changes. */
function reshape(next, rename) {
  finish(true)
  changed(next)
  if (rename) {
    const [a, b] = rename, swap = (k) => k === a ? b : k
    for (const f of book.formulas) f.text = renameInFormula(f.text, a.split('\n')[0], b.split('\n')[0])
    for (const c of columns) if (keyOf(c) === a && c.type === 'link') void renameThere(c, b.split('\n')[0])
    for (const part of [book.types, book.links, ...book.list.map((v) => v.widths)]) if (a in part) { part[b] = part[a]; delete part[a] }
    for (const v of book.list) {
      v.hidden = v.hidden.map(swap); v.order = v.order.map(swap)
      for (const one of ['group', 'lane', 'cover', 'date']) if (v[one]) v[one] = swap(v[one])
      for (const list of [v.sorts, v.filters]) for (const item of list) item.column = swap(item.column)
    }
  }
  settle()
  remembered()
}

// ---------------------------------------------------------------- drawing
function redraw() {
  closePop?.()
  nodes.clear(); rowsBox.replaceChildren(); shown = false
  const bad = !doc, blank = doc && !columns.length, none = doc && !blank && !order.length && !bands.length && rows.length > 0
  grid.hidden = bad || blank || !isGrid(); $('cards').hidden = bad || blank || isGrid(); $('empty').hidden = !(bad || blank)
  if (bad || blank) put($('empty'), [icon('table'), ...(bad
    ? [el('strong', { textContent: broken || t('无法读取这个文件') }), el('span', { textContent: t('原文件没有改动，可以在「更多」里以纯文本查看。') })]
    : [el('strong', { textContent: t('这是一张空表格') }), !locked() && button('plus', '建立表格', () => {
        const mark = /\.tsv$/i.test(target.name) ? '\t' : ','
        changed(Csv.openCsv(target.name, [t('名称'), t('状态'), t('备注')].join(mark) + ('\n' + mark + mark).repeat(3) + '\n'))
        settle(true)
      }, { className: 'main' })])])
  bar(); notice(); foot(); dock()
  if (!$('cards').hidden) return drawCards(none)
  if (grid.hidden) return
  const records = hasMade(), width = lefts.at(-1) + (records ? MADE : 0) + 44
  $('sheet').style.width = width + 'px'
  $('sheet').style.height = HEAD + height + 36 + 56 + 'px'
  rowsBox.style.setProperty('--lines', Math.max(1, Math.floor((H - 12) / 20)))
  heading(records)
  if (none) rowsBox.append(el('div', { className: 'add', style: { top: '14px' } }, el('span', {}, t('没有匹配的记录'), button('', '清除筛选和搜索', clearFilters))))
  else if (!locked()) rowsBox.append(el('button', { type: 'button', className: 'add', tabIndex: -1, style: { top: height + 'px' }, onclick: () => addRows(rows.length, [[]]) }, el('span', {}, icon('plus'), t('添加记录'))))
  rowsBox.append(...bands.map((b) => el('div', { className: 'band', style: { top: b.top + 'px' } }, el('button', { type: 'button', 'aria-expanded': String(!b.folded), onclick: () => { view.folded = b.folded ? view.folded.filter((v) => v !== b.value) : [...view.folded, b.value]; const y = grid.scrollTop; remembered(); sift(); grid.scrollTop = y; render() } },
    icon(b.folded ? 'right' : 'down'), el('small', { textContent: b.field.label }), b.value ? content(b.value, { ...b.field, type: /Select$|link/.test(b.field.type) ? b.field.type : 'text' }, { quiet: true }) : el('em', { textContent: t('空') }), el('small', { textContent: b.count })))))
  render(); placeKeys()
}
function clearFind() { find = ''; $('search').value = '' }
function clearFilters() { clearFind(); view.filters = []; remembered(); sift() }
const pin = (i) => i < pinned ? i === pinned - 1 ? ' pin last' : ' pin' : ''
function heading(records) {
  const all = el('input', { type: 'checkbox', title: t('全选'), 'aria-label': t('全选'), checked: order.length > 0 && order.every((r) => checked.has(r)), onchange: (e) => { checked.clear(); picks = []; if (e.target.checked) order.forEach((r) => checked.add(r)); marks() } })
  put(head, [el('div', { className: 'num' }, all), ...cols.map((c, i) => {
    const k = keyOf(c), sort = view.sorts.findIndex((s) => s.column === k), rule = view.sorts[sort], filtered = view.filters.some((f) => f.column === k), wide = el('u')
    wide.onpointerdown = (e) => resize(e, c, wide)
    wide.ondblclick = (e) => { e.stopPropagation(); delete view.widths[k]; delete c.fit; c.width = undefined; remembered(); layout(); redraw() }
    const tool = (name, label, on, run) => iconOnly(name, label, (e) => { e.stopPropagation(); run(e.currentTarget.closest('.field'), e) }, { tabIndex: -1, data: { on, header: label } })
    return el('div', { className: 'field' + pin(i), role: 'columnheader', tabIndex: 0, title: c.label + ' · ' + (c.back ? t('双向关联') + ' · ' + c.back.file + ' · ' + c.back.field : c.formula ? t('公式') + ' · ' + c.formula.text : t(Csv.CSV_FIELD_LABELS[c.type])), 'aria-sort': rule ? rule.down ? 'descending' : 'ascending' : 'none', data: { c: i }, style: { width: c.size + 'px', ...(i < pinned && { left: lefts[i] + 'px' }) },
      onpointerdown: (e) => grab(e, c), oncontextmenu: (e) => { e.preventDefault(); fieldMenu(e.currentTarget, c) }, onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fieldMenu(e.currentTarget, c) } } },
      icon(iconOf(c)), el('span', { textContent: c.label }), el('div', { className: 'tools' },
        tool(rule ? rule.down ? 'sortDown' : 'sortUp' : 'sortBoth', '排序', !!rule, (_, e) => cycle(k, e.shiftKey)), rule && view.sorts.length > 1 && el('sup', { textContent: sort + 1 }),
        tool('filter', '筛选', filtered, (anchor) => quickFilter(anchor, c)), tool('dots', '字段菜单', false, (anchor) => fieldMenu(anchor, c))), wide)
  }), records && el('div', { className: 'made', style: { width: MADE + 'px' } }, icon('image'), el('span', { textContent: t('生成记录') })),
  !locked() && el('button', { type: 'button', className: 'plus', title: t('添加字段'), 'aria-label': t('添加字段'), onclick: (e) => addField(e.currentTarget, real()) }, icon('plus'))])
}
/** One click sorts, a second reverses, a third returns to the order of the file. Shift adds another field. */
function cycle(k, more) {
  finish(true)
  const rule = view.sorts.find((s) => s.column === k), rest = more ? view.sorts.filter((s) => s.column !== k) : []
  if (!rule) view.sorts = [...rest, { column: k, down: false }].slice(-3)
  else if (!rule.down) { rule.down = true; view.sorts = more ? view.sorts : [rule] } else view.sorts = rest
  applyView()
}
/** A click selects the whole field, a drag moves it. The file keeps its own order. */
function grab(e, c) {
  if (e.button || e.target.closest('button,u')) return
  e.preventDefault(); finish(true); closePop?.()
  const x0 = e.clientX, grip = x0 - e.currentTarget.getBoundingClientRect().left
  let ghost, last = x0, scrolling
  const put = () => {
    const area = grid.getBoundingClientRect(), i = cols.indexOf(c), x = last - area.left, px = x < lefts[pinned] ? x : x + grid.scrollLeft
    // Passing the middle of a neighbour swaps places, so a wide field does not flicker back and forth.
    let to = i
    while (to > 0 && px < lefts[to - 1] + cols[to - 1].size / 2) to--
    while (to < cols.length - 1 && px > lefts[to + 1] + cols[to + 1].size / 2) to++
    if (to === i) return
    const list = inOrder(columns, view.order).filter((o) => o !== c), next = cols.filter((o) => o !== c)[to]
    list.splice(next ? list.indexOf(next) : list.length, 0, c)
    view.order = list.map(keyOf)
    layout(); redraw(); mark()
  }
  const mark = () => { for (const n of grid.querySelectorAll(`[data-c="${cols.indexOf(c)}"]`)) n.dataset.moving = '' }
  const edge = () => {
    const area = grid.getBoundingClientRect(), right = last - (area.right - 56), left = area.left + lefts[pinned] + 40 - last, speed = Math.min(18, Math.max(right, left, 0) / 3)
    if (speed) { grid.scrollLeft += right > 0 ? speed : -speed; put() }
    scrolling = requestAnimationFrame(edge)
  }
  const move = (m) => {
    last = m.clientX
    if (!ghost && Math.abs(last - x0) < 5) return
    if (!ghost) { ghost = el('div', { className: 'ghost' }, icon(c.type), c.label); ghost.style.width = c.size + 'px'; document.body.append(ghost); mark(); scrolling = requestAnimationFrame(edge) }
    ghost.style.transform = `translate(${last - grip}px, ${grid.getBoundingClientRect().top}px)`
    put()
  }
  const stop = (u) => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop)
    cancelAnimationFrame(scrolling)
    if (ghost) { ghost.remove(); remembered(); redraw() }
    else if (u.type === 'pointerup' && order.length) { const i = cols.indexOf(c); from = { r: 0, c: i }; at = { r: order.length - 1, c: i }; shown = true; marks(); keys.focus({ preventScroll: true }) }
  }
  addEventListener('pointermove', move); addEventListener('pointerup', stop); addEventListener('pointercancel', stop)
}
function resize(e, c, handle) {
  e.preventDefault(); e.stopPropagation()
  const start = e.clientX - c.size
  handle.dataset.on = ''
  handle.setPointerCapture(e.pointerId)
  handle.onpointermove = (m) => { c.size = Math.round(Math.min(800, Math.max(60, m.clientX - start))); handle.parentElement.style.width = c.size + 'px' }
  handle.onpointerup = handle.onpointercancel = () => { handle.onpointermove = handle.onpointerup = handle.onpointercancel = null; view.widths[keyOf(c)] = c.size; remembered(); layout(); redraw() }
}
function line(r) {
  const row = order[r], checkbox = el('input', { type: 'checkbox', tabIndex: -1, checked: checked.has(row), 'aria-label': t('已选') + ' ' + (row + 1), onclick: (e) => check(r, e.target.checked, e.shiftKey) })
  return el('div', { className: 'row', role: 'row', 'aria-rowindex': r + 2, data: { row, flash: pointed.rows.has(row) && Date.now() < pointed.until }, style: { top: tops[r] + 'px', height: H + 'px' } },
    el('div', { className: 'num' }, el('span', { textContent: row + 1 }), checkbox, iconOnly('open', '展开记录', () => { record = row; panel() }, { tabIndex: -1 })),
    ...cols.map((c, i) => el('div', { className: 'cell' + pin(i), role: 'gridcell', data: { r, c: i, type: c.type }, style: { width: c.size + 'px', ...(i < pinned && { left: lefts[i] + 'px' }) } },
      content(rows[row][c.index], c, { size: H > 100 ? 320 : 160, find, compact: true, problem: c.problems?.get(row), onfile: (e, path, name) => { if (!(e.metaKey || e.ctrlKey || e.shiftKey)) lightbox(path, name) } }),
      /attachment|link/.test(c.type) && !c.formula && !locked() && iconOnly('plus', c.type === 'link' ? '关联' : '附件', () => openCell(), { className: 'put', tabIndex: -1 }), c.type === 'url' && rows[row][c.index].trim() && iconOnly('go', '打开网页', () => browse(rows[row][c.index]), { className: 'put go', tabIndex: -1 }))),
    hasMade() && madeCell(row))
}
function render() {
  if (grid.hidden) return
  const first = Math.max(0, rowAt(grid.scrollTop - 200)), last = Math.min(order.length, rowAt(grid.scrollTop + grid.clientHeight + 200) + 1)
  const wanted = new Set(order.slice(first, last))
  for (const [row, node] of nodes) if (!wanted.has(row)) { node.remove(); nodes.delete(row) }
  for (let r = first; r < last; r++) if (!nodes.has(order[r])) { const node = line(r); nodes.set(order[r], node); rowsBox.append(node) }
  grid.toggleAttribute('data-slid', pinned > 0 && grid.scrollLeft > 0)
  marks(true)
}
const box = () => ({ top: Math.min(at.r, from.r), bottom: Math.max(at.r, from.r), left: Math.min(at.c, from.c), right: Math.max(at.c, from.c) })
/** Selection is drawn on the cells themselves, so it also follows the frozen column. */
function marks(quiet) {
  const b = box(), many = b.top !== b.bottom || b.left !== b.right
  for (const [row, node] of nodes) {
    node.toggleAttribute('data-checked', checked.has(row))
    node.firstChild.querySelector('input').checked = checked.has(row)
    for (const cell of node.querySelectorAll('.cell')) {
      const r = +cell.dataset.r, c = +cell.dataset.c, n = picks.findIndex((p) => p.row === row && p.column === cols[c].index)
      cell.toggleAttribute('data-active', shown && r === at.r && c === at.c)
      cell.toggleAttribute('data-in', shown && many && r >= b.top && r <= b.bottom && c >= b.left && c <= b.right)
      if (n >= 0) cell.dataset.pick = n + 1; else delete cell.dataset.pick
    }
  }
  for (const card of document.querySelectorAll('#cards [data-row], .pop [data-row]')) { const on = checked.has(+card.dataset.row); card.toggleAttribute('data-checked', on); const box = card.querySelector('.check'); if (box) box.checked = on }
  if (!quiet) { const all = head.querySelector('.num input'); if (all) all.checked = order.length > 0 && order.every((r) => checked.has(r)); foot(); dock() }
}
function bar() {
  const tool = (name, label, onclick, on, props = {}) => button(name, label, onclick, { title: t(label), 'aria-label': t(label), data: { on, tool: name }, ...props })
  const ready = !!doc && columns.length > 0
  const filters = view.filters.length, sorts = view.sorts.length, hidden = columns.filter((c) => view.hidden.includes(keyOf(c))).length
  const counted = (node, n) => { if (n) node.append(el('span', { className: 'n', textContent: n })); return node }
  const named = (node, c) => { if (c) node.append(el('span', { className: 'n', textContent: c.label })); return node }
  put($('bar'), [
    iconOnly('undo', '撤销', () => step(true), { disabled: !undo.length || locked() }), iconOnly('redo', '重做', () => step(false), { disabled: !redo.length || locked() }),
    tool('plus', '添加记录', () => addRows(rows.length, [[]]), false, { disabled: !ready || locked() }), el('i'),
    counted(tool('filter', '筛选', (e) => filterMenu(e.currentTarget), filters > 0, { disabled: !ready }), filters),
    isGrid() && tool('group', '分组', (e) => groupMenu(e.currentTarget), !!view.group, { disabled: !ready }),
    view.kind === 'board' && named(tool('lane', '分组', (e) => laneMenu(e.currentTarget), false, { disabled: !ready }), laneColumn()),
    view.kind === 'calendar' && named(tool('date', '日期', (e) => dateMenu(e.currentTarget), false, { disabled: !ready }), dateColumn()),
    counted(tool('sort', '排序', (e) => sortMenu(e.currentTarget), sorts > 0, { disabled: !ready }), sorts),
    isGrid() ? tool('height', '行高', (e) => heightMenu(e.currentTarget), false, { disabled: !ready }) : view.kind !== 'calendar' && tool('card', '卡片', (e) => cardMenu(e.currentTarget), false, { disabled: !ready }),
    counted(tool('fields', '字段', (e) => fieldsMenu(e.currentTarget), hidden > 0, { disabled: !ready }), hidden && `${cols.length}/${columns.length}`)])
  put($('side'), [tool('chat', '引用到对话', () => void bohu.ui.reference().catch(say), false), ...extra(),
    iconOnly('more', '更多', (e) => pop(e.currentTarget, [item('text', '以纯文本查看', () => void flush().then(() => bohu.ui.plain()).catch(say))], { width: 180 }))])
  tabs(ready)
  fitBar()
}
/** Labels give way to icons only when they really do not fit. */
function fitBar() { for (const [node, inner] of [[$('bar'), $('bar')], [$('tabs'), $('views')]]) { node.removeAttribute('data-tight'); node.toggleAttribute('data-tight', inner.scrollWidth > inner.clientWidth) } }
function extra() {
  if (!rows.length) return []
  const list = []
  if (Csv.looksLikeTimeline(columns.map((c) => c.name))) list.push(['film', '剪成短片', Csv.cutPrompt()])
  if (columns.some((c) => /^(?:评论|留言|评论内容|评论正文|留言内容|comments?|comment text)$/i.test(c.name.trim()))) list.push(['text', '策划选题', Csv.existingCommentsPrompt])
  return list.map(([name, label, text]) => button(name, label, () => void bohu.ui.reference(text).catch(say), { title: t(label), 'aria-label': t(label) }))
}
function foot() {
  const parts = []
  const visible = bands.length ? bands.reduce((n, b) => n + b.count, 0) : order.length
  if (doc) parts.push(visible === rows.length ? `${rows.length} ${t('条记录')}` : `${t('显示')} ${visible} / ${rows.length} ${t('条记录')}`)
  const b = box(), n = (b.bottom - b.top + 1) * (b.right - b.left + 1)
  if (shown && n > 1 && order.length) {
    const values = []
    for (let r = b.top; r <= b.bottom; r++) for (let c = b.left; c <= b.right; c++) values.push(rows[order[r]][cols[c].index])
    const numbers = values.filter(Csv.isCsvNumber).map(Number), sum = numbers.reduce((a, v) => a + v, 0), neat = (v) => String(+v.toFixed(4))
    parts.push(`${t('计数')} ${values.filter((v) => v.trim()).length}`)
    if (numbers.length > 1) parts.push(`${t('求和')} ${neat(sum)}`, `${t('平均')} ${neat(sum / numbers.length)}`)
  }
  const note = trouble ? '' : readonly || (doc && !utf8) ? '只读' : status
  put($('foot'), [...parts.map((p) => el('span', { textContent: p })), el('b'), note && el('span', { id: 'status', role: 'status', textContent: t(note) })])
}

// ---------------------------------------------------------------- menus
/** The parts of the top row that never change. */
function prepare() {
  const input = $('search'), run = () => { find = input.value.trim().toLowerCase(); sift(true) }
  input.placeholder = t('搜索'); input.setAttribute('aria-label', t('搜索'))
  $('find').prepend(icon('search'))
  input.oninput = (e) => { if (!e.isComposing) run() }
  input.addEventListener('compositionend', run)
  put($('another'), [icon('plus')]); $('another').title = t('添加视图'); $('another').setAttribute('aria-label', t('添加视图'))
  $('another').onclick = (e) => addView(e.currentTarget)
}
const iconOf = (c) => c.back ? 'back' : c.formula ? 'formula' : c.type
const item = (name, label, run, props = {}) => button(name, label, () => { closePop?.(); run() }, props)
const chosen = (on) => on && el('em', { textContent: '✓' })
function applyView() { remembered(); layout(); sift(true) }
function setType(c, type) {
  if (type) book.types[keyOf(c)] = type; else delete book.types[keyOf(c)]
  c.type = undefined; delete c.fit
  columns = columns.filter((other) => other !== c)
  remembered(); settle()
}
function fieldMenu(anchor, c) {
  finish(true)
  const k = keyOf(c), field = () => head.querySelector(`[data-c="${cols.indexOf(c)}"]`), sort = (down) => { view.sorts = [{ column: k, down }]; applyView() }
  pop(anchor, [
    el('h4', { textContent: c.back ? t('双向关联') + ' · ' + c.back.file + ' · ' + c.back.field : c.formula ? t('公式') + ' · ' + c.formula.text : t(book.types[k] ? '字段' : '自动识别') + ' · ' + t(Csv.CSV_FIELD_LABELS[c.type]) }),
    c.back ? item('text', '重命名', () => ask(field(), c.name, '字段名称', (name) => { if (columns.some((o) => o !== c && o.name === name)) return say('已经有名为「' + name + '」的字段'); for (const f of book.formulas) f.text = renameInFormula(f.text, c.name, name); c.back.name = name; settle(); remembered() })) : c.formula ? item('formula', '编辑公式', () => editFormula(field(), c)) : el('div', { className: 'kinds' }, ...kinds.map((type) => item(type, Csv.CSV_FIELD_LABELS[type], () => { setType(c, type); if (type === 'link') { const next = columns.find((o) => keyOf(o) === k); if (!next.file) void pickTable(field(), next) } }, { data: { on: type === c.type } }))), book.types[k] && item('', '自动识别', () => setType(c)), el('hr'),
    item('sortUp', '升序', () => sort(false)), item('sortDown', '降序', () => sort(true)),
    item('filter', '按此字段筛选', () => quickFilter(field(), c)),
    item('group', view.group === k ? '取消分组' : '按此字段分组', () => { view.group = view.group === k ? undefined : k; view.folded = []; applyView() }), el('hr'),
    item('pin', cols.indexOf(c) === pinned - 1 ? '取消冻结' : '冻结到此字段', () => { const i = cols.indexOf(c); view.frozen = i === pinned - 1 ? 0 : i + 1; applyView(); if (pinned < view.frozen) say('窗口太窄，放宽后会冻结到此字段', 'ok') }),
    item('fields', '适应内容宽度', () => { delete view.widths[k]; delete c.fit; c.width = undefined; applyView() }), item('eye', '隐藏字段', () => { if (cols.length < 2) return say('至少保留一个字段'); view.hidden.push(k); applyView() }),
    c.type === 'link' && !c.virtual && c.file && item('back', '在关联的表格里也显示', () => void showThere(c)),
    ...(c.back ? [el('hr'), item('trash', '不再显示', () => { book.backs = book.backs.filter((b) => b !== c.back); settle(); remembered() }, { data: { bad: true } })] : c.formula ? [el('hr'), item('trash', '删除字段', () => { book.formulas = book.formulas.filter((f) => f !== c.formula); settle(); remembered() }, { data: { bad: true } })] : locked() ? [] : [item('text', '重命名', () => nameField(field(), c)), item('plus', '在左侧插入字段', () => addField(field(), c.index, k)), item('plus', '在右侧插入字段', () => addField(field(), c.index + 1)), item('formula', '在右侧插入公式', () => editFormula(field(), null, { beside: k })), el('hr'),
      item('trash', '删除字段', () => { try { reshape(Csv.removeColumn(doc, c.index)) } catch (error) { say(error) } }, { data: { bad: true } })])], { width: 330, keep: true })
}
function nameField(anchor, c) {
  const done = () => {
    const name = input.value.trim()
    if (name && name !== c.name) {
      const taken = columns.filter((o) => o !== c && o.name === name && o.index < c.index).length
      try { reshape(Csv.renameColumn(doc, c.index, name), [keyOf(c), name + '\n' + taken]) } catch (error) { say(error) }
    }
    closePop?.()
  }
  const input = el('input', { type: 'text', value: c.name, 'aria-label': t('字段名称'), onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) done() } })
  pop(anchor, [input, el('div', { className: 'end' }, button('', '重命名', done, { className: 'main' }))], { width: 240 })
  input.select()
}
/** @param before the field it goes in front of, when fields were rearranged */
function addField(anchor, place, before) {
  finish(true)
  let type = 'text'
  const taken = new Set(columns.map((c) => c.name))
  const done = () => {
    if (type === 'back') return void pickBack(anchor.isConnected ? anchor : head.querySelector('.plus'), input.value.trim())
    if (type === 'formula') return editFormula(anchor.isConnected ? anchor : head.querySelector('.plus'), null, { name: input.value.trim() })
    let name = input.value.trim() || t('新字段'), n = 2
    if (!input.value.trim()) while (taken.has(name)) name = t('新字段') + ' ' + n++
    closePop?.()
    const same = columns.filter((c) => c.name === name && c.index < place).length
    book.types[name + '\n' + same] = type
    if (before && view.order.length) view.order.splice(Math.max(0, view.order.indexOf(before)), 0, name + '\n' + same)
    try { reshape(Csv.insertColumn(doc, place, name)) } catch (error) { return say(error) }
    at.c = from.c = Math.max(0, cols.findIndex((c) => c.index === place)); shown = true; marks(); reveal(); keys.focus({ preventScroll: true })
    if (type === 'link') { const made = columns.find((c) => c.index === place); void pickTable(head.querySelector(`[data-c="${cols.indexOf(made)}"]`) ?? $('bar'), made) }
  }
  const input = el('input', { type: 'text', placeholder: t('字段名称'), 'aria-label': t('字段名称'), onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) done() } })
  const choices = el('div', { className: 'kinds' }, ...[...kinds, 'back', 'formula'].map((k) => button(k, Csv.CSV_FIELD_LABELS[k] ?? (k === 'back' ? '双向关联' : '公式'), (e) => { type = k; for (const b of choices.children) b.toggleAttribute('data-on', b === e.currentTarget); input.focus() }, { data: { on: k === type } })))
  pop(anchor, [input, choices, el('div', { className: 'end' }, button('', '添加', done, { className: 'main' }))], { width: 320 })
}
function fieldsMenu(anchor) {
  finish(true)
  const toggle = (c, on) => { const k = keyOf(c); if (!on && cols.length < 2) { say('至少保留一个字段'); return false } view.hidden = on ? view.hidden.filter((h) => h !== k) : [...view.hidden, k]; keepOpen(applyView, anchor, fieldsMenu); return true }
  pop(anchor, [...columns.map((c) => el('label', {}, el('input', { type: 'checkbox', checked: cols.includes(c), onchange: (e) => { if (!toggle(c, e.target.checked)) e.target.checked = true } }), icon(iconOf(c)), c.label)),
    made.size > 0 && el('hr'), made.size > 0 && el('label', {}, el('input', { type: 'checkbox', checked: !view.noRecords, onchange: (e) => { view.noRecords = !e.target.checked; keepOpen(applyView, anchor, fieldsMenu) } }), icon('image'), t('生成记录')),
    el('hr'), cols.length < columns.length && item('eye', '显示全部字段', () => { view.hidden = []; applyView() }), !locked() && button('plus', '添加字段', () => addField($('bar').querySelector('[data-tool=fields]'), real()))], { width: 240, keep: true })
}
/** Menus that change the table live are drawn again on the new toolbar. */
function keepOpen(change, anchor, menu) { const name = anchor.dataset.tool, top = document.querySelector('.pop')?.scrollTop; change(); menu($('bar').querySelector(`[data-tool=${name}]`)); const node = document.querySelector('.pop'); if (node && top) node.scrollTop = top }
const pick = (options, value, onchange, label) => { const s = el('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) }, ...options.map(([v, text]) => el('option', { value: v, textContent: text }))); s.value = value; return s }
/** Tick the values to keep, as in a spreadsheet. It is one of the toolbar's conditions, so both show the same. */
function quickFilter(anchor, c) {
  finish(true)
  const k = keyOf(c), parts = (r) => valuesOf(r[c.index], c), counts = new Map()
  for (const r of rows) for (const v of parts(r)) counts.set(v, (counts.get(v) ?? 0) + 1)
  const all = [...counts].sort(([a], [b]) => !a || !b ? (a ? -1 : 1) : compare(a, b, c.type)), kept = () => view.filters.find((f) => f.column === k && f.test === 'in')
  const set = (values) => {
    view.filters = view.filters.filter((f) => f !== kept())
    if (values.length < all.length) view.filters.push({ column: k, test: 'in', value: values })
    remembered(); order = arrange(rows, columns, view, find, plainText); group(); at.r = 0; from = { ...at }; grid.scrollTop = 0
    // The table behind is drawn again while this stays open.
    const close = closePop; closePop = null; redraw(); closePop = close
    draw()
  }
  const input = el('input', { type: 'text', placeholder: t('搜索'), 'aria-label': t('搜索'), oninput: () => draw() }), list = el('div', { className: 'values' })
  const draw = () => {
    const word = input.value.trim().toLowerCase(), on = kept()?.value ?? all.map(([v]) => v), found = all.filter(([v]) => v.toLowerCase().includes(word)), few = found.slice(0, 300)
    const every = found.length > 0 && found.every(([v]) => on.includes(v))
    put(list, [el('label', {}, el('input', { type: 'checkbox', checked: every, indeterminate: !every && found.some(([v]) => on.includes(v)), onchange: () => { const names = found.map(([v]) => v); set(every ? on.filter((v) => !names.includes(v)) : [...new Set([...(kept() ? on : []), ...names])]) } }), t('全选')),
      ...few.map(([v, n]) => el('label', { ondblclick: () => set([v]) }, el('input', { type: 'checkbox', checked: on.includes(v), onchange: (e) => set(e.target.checked ? [...on, v] : on.filter((o) => o !== v)) }), v ? /Select$/.test(c.type) ? tag(v) : c.type === 'link' ? el('span', { textContent: linkTo(v, c).text }) : el('span', { textContent: v.split(/[/\\]/).at(c.type === 'attachment' ? -1 : 0) || v }) : el('em', { textContent: t('空') }), el('small', { textContent: n }))),
      !found.length && el('p', { textContent: t('没有匹配的记录') }), found.length > 300 && el('p', { textContent: `… ${found.length}` })])
  }
  draw()
  pop(anchor, [input, list, el('div', { className: 'end' }, button('', '更多条件', () => { view.filters.push({ column: k, test: testsFor(c.type)[0], value: '' }); applyView(); filterMenu($('bar').querySelector('[data-tool=filter]')) }), button('', '清除', () => { view.filters = view.filters.filter((f) => f.column !== k); closePop?.(); applyView() }))], { width: 250 })
}
function groupMenu(anchor) {
  finish(true)
  const set = (k) => { view.group = k; view.folded = []; applyView() }
  pop(anchor, [view.group && item('close', '取消分组', () => set()), view.group && bands.length > 1 && item(bands.every((b) => b.folded) ? 'down' : 'right', bands.every((b) => b.folded) ? '全部展开' : '全部收起', () => { view.folded = bands.every((b) => b.folded) ? [] : bands.map((b) => b.value); applyView() }), view.group && el('hr'),
    ...columns.filter((c) => c.type !== 'attachment').map((c) => { const b = item(c.type, '', () => set(keyOf(c))); b.append(el('span', { textContent: c.label })); if (view.group === keyOf(c)) b.append(chosen(true)); return b })], { width: 220, keep: true })
}
function filterMenu(anchor) {
  finish(true)
  const again = () => keepOpen(applyView, anchor, filterMenu)
  const fields = columns.map((c) => [keyOf(c), c.label])
  pop(anchor, [...view.filters.map((f, i) => {
    const c = columns.find((o) => keyOf(o) === f.column)
    if (!c) return null
    if (f.test === 'in') return el('div', { className: 'rule' }, pick(fields, f.column, (v) => { Object.assign(f, { column: v, test: testsFor(columns.find((o) => keyOf(o) === v).type)[0], value: '' }); again() }, t('字段')), button('', `${t('是其中之一')} · ${f.value.length}`, () => quickFilter($('bar').querySelector('[data-tool=filter]'), c)), iconOnly('close', '删除', () => { view.filters.splice(i, 1); again() }))
    const needs = !['empty', 'full'].includes(f.test), set = (value) => { f.value = value; remembered(); order = arrange(rows, columns, view, find, plainText); group(); at = { r: 0, c: at.c }; from = { ...at }; grid.scrollTop = 0; const close = closePop; closePop = null; redraw(); closePop = close }
    const value = !needs ? null : c.type === 'checkbox' ? pick([['', '…'], ['yes', '✓'], ['no', '✗']], f.value, set, t('输入内容'))
      : c.options?.length ? pick([['', '…'], ...c.options.map((o) => [o, o])], f.value, set, t('输入内容'))
      : el('input', { type: c.type === 'date' ? 'date' : 'text', value: f.value ?? '', placeholder: t('输入内容'), 'aria-label': t('输入内容'), oninput: (e) => set(e.target.value) })
    return el('div', { className: 'rule' }, pick(fields, f.column, (v) => { const next = columns.find((o) => keyOf(o) === v); Object.assign(f, { column: v, test: testsFor(next.type)[0], value: '' }); again() }, t('字段')),
      pick(testsFor(c.type).map((k) => [k, t(testLabel(k, c.type))]), f.test, (v) => { f.test = v; again() }, t('筛选')), value, iconOnly('close', '删除', () => { view.filters.splice(i, 1); again() }))
  }), button('plus', '添加条件', () => { const c = cols[at.c] ?? columns[0]; view.filters.push({ column: keyOf(c), test: testsFor(c.type)[0], value: '' }); again() }),
  view.filters.length > 0 && button('', '清除', () => { view.filters = []; again() })], { width: view.filters.length ? 410 : 200, keep: true })
}
function sortMenu(anchor) {
  finish(true)
  const again = () => keepOpen(applyView, anchor, sortMenu), free = columns.filter((c) => !view.sorts.some((s) => s.column === keyOf(c)))
  pop(anchor, [...view.sorts.map((s, i) => el('div', { className: 'rule' }, pick(columns.map((c) => [keyOf(c), c.label]), s.column, (v) => { s.column = v; again() }, t('字段')),
    pick([['', t('升序')], ['down', t('降序')]], s.down ? 'down' : '', (v) => { s.down = !!v; again() }, t('排序')), iconOnly('close', '删除', () => { view.sorts.splice(i, 1); again() }))),
  view.sorts.length < 3 && free.length > 0 && button('plus', '添加排序', () => { view.sorts.push({ column: keyOf(free.find((c) => c === cols[at.c]) ?? free[0]), down: false }); again() }),
  view.sorts.length > 0 && button('', '清除', () => { view.sorts = []; again() })], { width: view.sorts.length ? 330 : 200, keep: true })
}
function heightMenu(anchor) {
  finish(true)
  pop(anchor, [['short', '紧凑'], ['medium', '标准'], ['tall', '宽松'], ['extra', '特高']].map(([k, label]) => { const b = item('', label, () => { view.height = k; for (const c of columns) delete c.fit; applyView() }); if (heights[k] === H) b.append(chosen(true)); return b }), { width: 150 })
}
function cellMenu(e, r, card) {
  const row = order[r], list = checked.has(row) ? [...checked] : card ? [row] : [...new Set(order.slice(box().top, box().bottom + 1))]
  const lots = list.length > 1 ? ' ' + list.length : ''
  const named = (node) => { if (lots) node.append(el('span', { textContent: lots })); return node }
  pop({ left: e.clientX, top: e.clientY, bottom: e.clientY }, [
    item('open', '展开记录', () => { record = row; panel() }), item('copy', '复制', () => void bohu.ui.copy(card ? Csv.copyRows(list.map((r) => cols.map((c) => rows[r][c.index]))) : copied()).then(() => say('已复制所选内容', 'ok'), say)), named(item('chat', '引用到对话', () => refer(list))),
    ...(locked() ? [] : [el('hr'), !card && item('plus', '在下方插入', () => addRows(row + 1, [blank(row)], r + 1)), named(item('copy', '创建副本', () => copyRecords(list))), el('hr'), named(item('trash', '删除', () => removeRows(list), { data: { bad: true } }))])], { width: 190 })
}

// ---------------------------------------------------------------- moving around and editing
function reveal() {
  if (grid.hidden || !order.length) return
  const top = tops[at.r], left = lefts[at.c], fixed = lefts[pinned], right = lefts[at.c + 1]
  if (top < grid.scrollTop) grid.scrollTop = top
  else if (top + H + HEAD > grid.scrollTop + grid.clientHeight) grid.scrollTop = top + H + HEAD - grid.clientHeight + 2
  if (at.c >= pinned) {
    if (left < grid.scrollLeft + fixed) grid.scrollLeft = left - fixed
    else if (right > grid.scrollLeft + grid.clientWidth) grid.scrollLeft = Math.min(left - fixed, right - grid.clientWidth + 2)
  }
  render(); placeKeys()
}
function placeKeys() {
  if (!cols[at.c]) return
  keys.style.left = (at.c < pinned ? grid.scrollLeft : 0) + lefts[at.c] + 'px'
  keys.style.top = HEAD + (tops[at.r] ?? 0) + 'px'
  const width = cols[at.c].size
  keys.style.width = (editing?.plain ? Math.max(width, Math.min(280, grid.clientWidth - NUMBER - 20)) : width) + 'px'
  keys.style.height = H + 'px'
  if (editing) keys.style.height = Math.min(280, Math.max(H, keys.scrollHeight)) + 'px'
  keys.setAttribute('aria-label', cols[at.c].label + ' ' + (order[at.r] + 1) + '：' + (rows[order[at.r]]?.[cols[at.c].index] ?? ''))
}
function go(r, c, extend) {
  if (!order.length) return
  at = { r: Math.max(0, Math.min(order.length - 1, r)), c: Math.max(0, Math.min(cols.length - 1, c)) }
  if (!extend) from = { ...at }
  shown = true
  reveal(); marks()
  back()
}
const here = () => ({ row: order[at.r], column: cols[at.c], value: rows[order[at.r]]?.[cols[at.c]?.index] ?? '' })
/** Typing starts here too: the text box is always under the active cell, so the first key, or an input method, lands in it. */
function openCell(typed) {
  const { row, column, value } = here()
  if (row === undefined || editing) return
  if (locked()) { keys.value = ''; if (typed === undefined && !['attachment', 'checkbox'].includes(column.type)) { record = row; panel() } return }
  const cell = nodes.get(row)?.querySelectorAll('.cell')[at.c], set = (next) => edit([{ row, column: column.index, value: next }])
  if (column.formula) { keys.value = ''; return typed === undefined ? editFormula(cell, column) : say('公式由表格计算，不能直接修改') }
  if (column.type === 'link') { keys.value = ''; return chooseLinks(cell, column, value, set, typed) }
  if (column.type === 'checkbox') { keys.value = ''; return typed === undefined || typed === ' ' ? set(toggled(column, value)) : undefined }
  if (column.type === 'attachment') { keys.value = ''; return choosePictures(cell, value, set, typed) }
  if (column.type === 'date' && typed === undefined) return chooseDate(cell, column, value, set)
  const choice = /Select$/.test(column.type)
  editing = { row, column, before: value, plain: !choice }
  keys.dataset.open = ''
  if (typed === undefined) keys.value = choice ? '' : value
  keys.placeholder = choice ? (column.type === 'singleSelect' && value) || t('搜索或新建选项') : ''
  placeKeys()
  if (typed === undefined) keys.setSelectionRange(keys.value.length, keys.value.length)
  if (choice) editing.list = chooseOption(cell, column, value, (next) => { set(next); editing && (editing.before = next) }, () => finish(false), keys)
}
function finish(save) {
  if (!editing) return
  const { row, column, plain, before, marked } = editing, value = keys.value
  editing = null
  delete keys.dataset.open
  keys.value = ''; keys.placeholder = ''
  closePop?.()
  if (save && plain && value !== before) edit([{ row, column: column.index, value }])
  else if (stale) setTimeout(refresh)
  if (marked && doc === saved) void bohu.ui.dirty(false)
  placeKeys()
}
function toggled(column, value) {
  const words = rows.map((r) => r[column.index].trim()).filter(Boolean), sets = [['是', '否'], ['✓', '✗'], ['✔', '✘'], ['√', '×'], ['☑', '☐'], ['yes', 'no'], ['Yes', 'No'], ['TRUE', 'FALSE'], ['True', 'False']]
  const [yes, no] = sets.find((s) => words.some((w) => s.includes(w))) ?? ['true', 'false']
  if (!Csv.isChecked(value)) return yes
  // A table that marks only what is done keeps leaving the rest empty.
  return words.length && !words.some((w) => !Csv.isChecked(w)) && rows.some((r) => !r[column.index].trim()) ? '' : no
}
/** Filters while typing. With several values the list stays open. */
function chooseOption(anchor, column, value, set, done, input) {
  const own = !input, many = column.type === 'multiSelect'
  let current = many ? Csv.csvValues(value) : value ? [value] : [], focus = 0, options = []
  input ??= el('input', { type: 'text', placeholder: t('搜索或新建选项'), 'aria-label': t('搜索或新建选项') })
  const list = el('div'), choose = (option) => {
    if (many) { current = current.includes(option) ? current.filter((v) => v !== option) : [...current, option]; set(joined(current)); input.value = ''; draw(); if (own) input.focus() }
    else { set(current[0] === option ? '' : option); close() }
  }
  const draw = () => {
    const word = input.value.trim(), found = [...new Set([...column.options, ...current])].filter((o) => o.toLowerCase().includes(word.toLowerCase()))
    options = word && !found.includes(word) ? [...found, word] : found
    focus = Math.min(focus, Math.max(0, options.length - 1))
    list.replaceChildren(...options.map((o, i) => el('button', { type: 'button', tabIndex: -1, style: { width: '100%' }, data: { on: i === focus }, onclick: () => choose(o) }, word && i === options.length - 1 && !found.includes(word) && el('span', { textContent: t('新建') }), tag(o), chosen(current.includes(o)))),
      ...(options.length ? [] : [el('p', { textContent: t('搜索或新建选项') })]))
    list.children[focus]?.scrollIntoView({ block: 'nearest' })
  }
  const key = (e) => {
    if (e.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); focus = (focus + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % Math.max(1, options.length); draw() }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (many && !input.value.trim() && !own && !options.length) return close(); if (options[focus] !== undefined) choose(options[focus]) }
    else if (e.key === 'Backspace' && !input.value && many && current.length) { current = current.slice(0, -1); set(joined(current)); draw() }
  }
  const { node, close } = pop(anchor, [own && input, list], { width: 230, keep: true, onclose: done })
  node.addEventListener('pointerdown', (e) => { if (e.target !== input) e.preventDefault() })
  if (own) { input.addEventListener('input', () => { focus = 0; draw() }); input.addEventListener('keydown', key); input.focus() }
  draw()
  return { key, filter: () => { focus = 0; draw() }, node }
}
const back = () => isGrid() ? keys.focus({ preventScroll: true }) : $('cards').querySelector(`[data-row="${back.row}"]`)?.focus({ preventScroll: true })
function chooseDate(anchor, column, value, set, done = back) {
  const write = (day) => writeDay(day, value, rows.map((r) => r[column.index]).find(dateParts))
  const input = el('input', { type: 'date', 'aria-label': column.label, value: dayOf(value), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finishDate(input.value) } } })
  const finishDate = (v) => { closePop?.(); set(write(v)) }
  pop(anchor, [input, el('div', { className: 'end' }, button('', '清空日期', () => finishDate('')), button('', '今天', () => finishDate(today())), button('', '确定', () => finishDate(input.value), { className: 'main' }))], { width: 230, onclose: done })
}
const today = () => { const now = new Date(); return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-') }
let library
async function choosePictures(anchor, value, set, typed = '', done = back) {
  let current = Csv.csvValues(value)
  const input = el('input', { type: 'text', placeholder: t('搜索项目素材'), 'aria-label': t('搜索项目素材'), value: typed.trim(), oninput: () => draw() }), list = el('div', { className: 'media' }), note = el('p', { hidden: true })
  const draw = () => {
    if (!library) return
    const word = input.value.trim().toLowerCase(), paths = current.map((r) => toProject(r))
    const found = library.filter((m) => m.path.toLowerCase().includes(word)).sort((a, b) => paths.includes(b.path) - paths.includes(a.path)).slice(0, 120)
    note.hidden = found.length > 0; note.textContent = t(library.length ? '没有匹配的素材' : '项目里还没有素材')
    list.replaceChildren(...found.map((m) => el('button', { type: 'button', title: m.path.slice(8), 'aria-pressed': String(paths.includes(m.path)), onclick: () => {
      const i = current.findIndex((r) => toProject(r) === m.path)
      current = i >= 0 ? current.filter((_, n) => n !== i) : [...current, fromProject(m.path)]
      set(joined(current)); draw()
    } }, m.type === 'audio' ? el('i', {}, icon('sound')) : el('img', { src: bohu.thumb(m.path, 160), alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(el('i', {}, icon(m.type === 'video' ? 'film' : 'image'))) }), el('span', { textContent: m.name }))))
    place()
  }
  const { place } = pop(anchor, [input, list, note], { width: 392, onclose: done })
  library = undefined
  try { library = await bohu.project.media() } catch (error) { note.hidden = false; note.textContent = error.message; return }
  draw()
}
function fill(value) {
  const b = box(), cells = []
  for (let r = b.top; r <= b.bottom; r++) for (let c = b.left; c <= b.right; c++) cells.push({ row: order[r], column: cols[c].index, value })
  edit(cells)
}
function copied() {
  if (picks.length) return picks.map((p) => rows[p.row][p.column]).join('\n')
  if (checked.size) return Csv.copyRows([cols.map((c) => c.name), ...picked().map((r) => cols.map((c) => rows[r][c.index]))])
  const b = box(), block = []
  for (let r = b.top; r <= b.bottom; r++) block.push(cols.slice(b.left, b.right + 1).map((c) => rows[order[r]][c.index]))
  return block.length === 1 && block[0].length === 1 ? block[0][0] : Csv.copyRows(block)
}
function paste(text) {
  if (locked() || !text || !order.length) return
  text = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  let block
  try { block = Csv.clipboardRows(text) } catch { block = text.split('\n').map((l) => l.split('\t')) }
  if (!block.length) return
  const b = box(), wide = Math.max(...block.map((l) => l.length))
  if (block.length === 1 && wide === 1) return fill(block[0][0])
  const old = { doc, checked: [...checked] }
  let next = doc, where
  // What does not fit gets its own rows and fields instead of being dropped.
  const extraColumns = Math.max(0, b.left + wide - cols.length), extraRows = Math.max(0, b.top + block.length - order.length)
  try {
    const fields = cols.map((c) => c.virtual ? -1 : c.index), taken = new Set(columns.map((c) => c.name))
    for (let i = 0; i < extraColumns; i++) { let name = t('新字段'), n = 2; while (taken.has(name)) name = t('新字段') + ' ' + n++; taken.add(name); next = Csv.insertColumn(next, real() + i, name); fields.push(real() + i) }
    if (extraRows) next = Csv.insertRows(next, rows.length, Array.from({ length: extraRows }, () => []))
    where = [...order, ...Array.from({ length: extraRows }, (_, i) => rows.length + i)]
    next = Csv.setCells(next, block.flatMap((l, r) => l.map((value, c) => ({ row: where[b.top + r], column: fields[b.left + c], value }))).filter(({ column }) => column >= 0))
    undo.push(old); redo = []; doc = next
    settle(); if (!view.group) { order = where; measure() }
  } catch (error) { return say(error) }
  from = { r: b.top, c: b.left }; at = { r: Math.min(order.length - 1, b.top + block.length - 1), c: Math.min(cols.length - 1, b.left + wide - 1) }
  // Fresh fields take the kind of what was pasted.
  for (const c of columns) if (c.inferred && !book.types[keyOf(c)] && c.type === 'text') c.type = Csv.csvColumns({ headers: [c.name], rows: rows.map((r) => [r[c.index]]) }, { version: 1, columns: [] })[0].type
  const a = at, f = from
  settle(); if (extraColumns) remembered()
  if (!view.group) { order = where; measure() }
  at = a; from = f; later(); redraw(); shown = true; marks()
}
function check(r, on, range) {
  const last = check.last ?? r
  finish(true); picks = []
  for (let i = Math.min(range ? last : r, r); i <= Math.max(range ? last : r, r); i++) on ? checked.add(order[i]) : checked.delete(order[i])
  check.last = r
  marks()
}
const picked = () => order.filter((r) => checked.has(r)).concat([...checked].filter((r) => !order.includes(r)))

keys.addEventListener('compositionstart', () => { if (!editing && shown && !['attachment', 'checkbox', 'link'].includes(here().column?.type) && !here().column?.formula) openCell('') })
keys.addEventListener('input', (e) => {
  if (!editing && !e.isComposing) openCell(keys.value)
  if (!editing) { if (!e.isComposing) keys.value = ''; return }
  // Closing the tab now would lose what is being typed.
  if (editing.plain && !editing.marked) { editing.marked = true; void bohu.ui.dirty(true) }
  editing.list?.filter(); placeKeys()
})
keys.addEventListener('blur', () => { if (editing?.plain) finish(true) })
keys.addEventListener('keydown', (e) => {
  if (e.isComposing) return
  const command = mac ? e.metaKey : e.ctrlKey, move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]
  if (editing) {
    if (e.key === 'Escape') { e.preventDefault(); return finish(false) }
    if (e.key === 'Tab') { e.preventDefault(); finish(true); return go(at.r, at.c + (e.shiftKey ? -1 : 1)) }
    if (editing.list) return editing.list.key(e)
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); finish(true); go(at.r + 1, at.c) }
    return
  }
  if (command && !e.altKey) {
    const k = e.key.toLowerCase()
    if (k === 'z') { e.preventDefault(); return step(!e.shiftKey) }
    if (k === 'y') { e.preventDefault(); return step(false) }
    if (k === 'a') { e.preventDefault(); if (!order.length) return; from = { r: 0, c: 0 }; at = { r: order.length - 1, c: cols.length - 1 }; shown = true; return marks() }
    if (move) { e.preventDefault(); return go(move[0] ? (move[0] > 0 ? order.length - 1 : 0) : at.r, move[1] ? (move[1] > 0 ? cols.length - 1 : 0) : at.c, e.shiftKey) }
    return
  }
  if (move) { e.preventDefault(); return go(at.r + move[0], at.c + move[1], e.shiftKey) }
  const page = Math.max(1, Math.floor((grid.clientHeight - HEAD) / H) - 1)
  if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); return go(at.r + (e.key === 'PageDown' ? page : -page), at.c, e.shiftKey) }
  if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); return go(at.r, e.key === 'Home' ? 0 : cols.length - 1, e.shiftKey) }
  // At either edge Tab leaves the grid, so the keyboard is never trapped in it.
  if (e.key === 'Tab') { const c = at.c + (e.shiftKey ? -1 : 1); if (c < 0 || c >= cols.length) return; e.preventDefault(); return go(at.r, c) }
  if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); return openCell() }
  if (e.key === ' ' && here().column?.type !== 'text') { e.preventDefault(); if (here().column?.type === 'checkbox') openCell(' '); return }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return fill('') }
  if (e.key === 'Escape') { if (closePop) { e.preventDefault(); return closePop() } if (record !== null) { record = null; return panel() } checked.clear(); picks = []; from = { ...at }; marks() }
})
addEventListener('keydown', (e) => {
  if ((mac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('search').focus(); $('search').select() }
  else if (!isGrid() && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && (mac ? e.metaKey : e.ctrlKey) && /^[zy]$/i.test(e.key)) { e.preventDefault(); step(e.key.toLowerCase() === 'z' && !e.shiftKey) }
  else if (!isGrid() && e.key === 'Escape' && record === null && !e.defaultPrevented && !document.querySelector('.pop')) { checked.clear(); marks() }
  else if (e.key === 'Escape' && record !== null && !e.defaultPrevented && e.target !== keys && !document.querySelector('.pop')) { record = null; panel(); back() }
})
keys.addEventListener('copy', (e) => { if (editing) return; e.preventDefault(); e.clipboardData.setData('text/plain', copied()) })
keys.addEventListener('cut', (e) => { if (editing) return; e.preventDefault(); e.clipboardData.setData('text/plain', copied()); if (!locked() && !picks.length && !checked.size) fill('') })
keys.addEventListener('paste', (e) => { if (editing) return; e.preventDefault(); paste(e.clipboardData.getData('text/plain')) })

const cellAt = (e) => { const cell = e.target.closest?.('.cell'); return cell && { r: +cell.dataset.r, c: +cell.dataset.c } }
rowsBox.addEventListener('pointerdown', (e) => {
  const cell = cellAt(e)
  if (!cell || e.target.closest('.put')) return
  finish(true); closePop?.()
  if (e.button === 2) { const b = box(); if (!shown || cell.r < b.top || cell.r > b.bottom || cell.c < b.left || cell.c > b.right) go(cell.r, cell.c); return }
  if (e.button) return
  if (mac ? e.metaKey : e.ctrlKey) { e.preventDefault(); pickCell(cell); return back() }
  if (e.pointerType === 'mouse') e.preventDefault()
  go(cell.r, cell.c, e.shiftKey && shown)
  if (e.target.closest('.tick') && !e.shiftKey) return openCell()
  if (e.pointerType !== 'mouse') return
  const move = (m) => {
    if (!(m.buttons & 1)) return stop()
    const area = grid.getBoundingClientRect()
    if (m.clientY > area.bottom - 20) grid.scrollTop += H / 2; else if (m.clientY < area.top + HEAD) grid.scrollTop -= H / 2
    if (m.clientX > area.right - 20) grid.scrollLeft += 30; else if (m.clientX < area.left + lefts[pinned] && cell.c >= pinned) grid.scrollLeft -= 30
    const y = m.clientY - area.top + grid.scrollTop - HEAD, x = m.clientX - area.left, inPin = x < lefts[pinned], px = inPin ? x : x + grid.scrollLeft
    const r = rowAt(y), found = lefts.findIndex((l) => l > px), c = Math.max(0, Math.min(cols.length - 1, (found < 0 ? lefts.length : found) - 1))
    if (r !== at.r || c !== at.c) { at = { r, c }; marks(); placeKeys() }
  }
  const stop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', stop) }
  addEventListener('pointermove', move); addEventListener('pointerup', stop)
})
rowsBox.addEventListener('dblclick', (e) => { if (cellAt(e) && !e.target.closest('.tick,.shot,.put')) openCell() })
rowsBox.addEventListener('contextmenu', (e) => { const cell = cellAt(e); e.preventDefault(); if (cell) cellMenu(e, cell.r) })
grid.addEventListener('scroll', () => requestAnimationFrame(() => { render(); if (editing || document.activeElement === keys) placeKeys() }))
new ResizeObserver(() => requestAnimationFrame(() => { const before = pinned; layout(); if (before !== pinned) redraw(); else { render(); fitBar() } })).observe(grid)
new ResizeObserver(() => requestAnimationFrame(() => { fitBar(); if (view.kind === 'calendar' && !$('cards').hidden) drawCards() })).observe($('cards'))

// ---------------------------------------------------------------- one record
function panel() {
  const side = $('record'), scroll = side.querySelector('main')?.scrollTop
  side.hidden = record === null
  if (record === null) return side.replaceChildren()
  const active = side.contains(document.activeElement) && document.activeElement.dataset.field, row = record, r = order.indexOf(row), step = (n) => { document.activeElement?.blur?.(); record = order[r + n]; panel() }
  const title = titleField(columns)
  back.row = row
  side.setAttribute('aria-label', t('展开记录'))
  side.replaceChildren(el('header', {}, el('strong', { textContent: `${row + 1} · ${rows[row][title.index].split('\n')[0] || t('未命名')}` }), iconOnly('up', '上一条', () => step(-1), { disabled: r <= 0 }), iconOnly('down', '下一条', () => step(1), { disabled: r < 0 || r >= order.length - 1 }),
    iconOnly('close', '关闭', () => { record = null; panel(); back() })), el('main', {}, ...columns.map((c) => {
    const value = rows[row][c.index], set = (next) => edit([{ row, column: c.index, value: next }]), refocus = () => $('record').querySelector(`[data-field="${c.index}"]`)?.focus()
    let field
    if (c.formula) field = el('div', { className: 'value', data: { formula: true } }, content(value, c, { size: 320, problem: c.problems?.get(row), onfile: (e, path, name) => lightbox(path, name) }) ?? '\u00a0')
    else if (/Select$|attachment|checkbox|date|link/.test(c.type)) {
      field = el('div', { className: 'value', role: 'button', tabIndex: 0, data: { field: c.index }, 'aria-label': c.label, onclick: (e) => {
        if (locked()) return
        const anchor = e.currentTarget
        if (c.type === 'checkbox') return set(toggled(c, value)); if (c.type === 'attachment') return void choosePictures(anchor, value, set, '', refocus)
        if (c.type === 'date') return chooseDate(anchor, c, value, set, refocus)
        if (c.type === 'link') return chooseLinks(anchor, c, value, set, '', refocus)
        chooseOption(anchor, c, value, set, refocus)
      }, onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.currentTarget.click() } } }, content(value, c, { size: 320, onfile: (e, path, name) => { e.stopPropagation(); lightbox(path, name) } }) ?? ' ')
    } else {
      field = el('textarea', { rows: 1, value, readOnly: locked(), 'aria-label': c.label, data: { field: c.index }, onchange: (e) => set(e.target.value), onkeydown: (e) => { if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); e.target.value = value; e.target.blur(); record = null; panel(); back() } } })
    }
    return el('section', {}, el('h5', {}, icon(iconOf(c)), c.label, c.type === 'url' && value.trim() && iconOnly('go', '打开网页', () => browse(value))), field)
  }), made.get(row)?.length > 0 && el('section', {}, el('h5', {}, icon('image'), t('生成记录')), ...versions(row))))
  if (scroll) side.querySelector('main').scrollTop = scroll
  if (active) side.querySelector(`[data-field="${active}"]`)?.focus({ preventScroll: true })
}

// ---------------------------------------------------------------- making pictures and clips from rows
const hasMade = () => made.size > 0 && !view.noRecords
const me = () => { const file = siblings.find((s) => s.path === 'project:' + target.path); return { id: file?.id, name: target.name, path: 'project:' + target.path } }
/** Seeds beside the table remember the row they came from. */
function relate() {
  index = Csv.shotIndex(columns, rows, doc === saved ? revision : undefined)
  const next = Csv.shotVersions(me(), siblings, index).versions
  // While an edit is being saved, links to a whole row cannot be checked yet.
  if (doc !== saved && next.size < made.size) return
  const before = made.size > 0, same = JSON.stringify([...next].map(([r, l]) => [r, l.map((v) => [v.seed.path, v.seed.mtime, v.result?.mtime])])) === relate.last
  made = next
  relate.last = JSON.stringify([...next].map(([r, l]) => [r, l.map((v) => [v.seed.path, v.seed.mtime, v.result?.mtime])]))
  if (before !== made.size > 0 && started && !editing) redraw()
  else if (!same && !isGrid()) { if (started && !$('cards').hidden) drawCards() }
  else if (!same) { nodes.forEach((n) => n.remove()); nodes.clear(); render() }
}
async function look() {
  siblings = (await bohu.project.siblings().catch(() => [])).map((s) => ({ ...s, kind: 'file', fileType: s.type }))
  if (doc) relate()
}
const cover = (v) => v.result ? el('img', { src: bohu.thumb(v.result.path, 160) + '?' + v.result.mtime, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(icon(v.result.type === 'video' ? 'film' : 'image')) }) : icon(v.seed.seed.kind === 'video' ? 'film' : 'image')
function madeCell(row) {
  const list = made.get(row)
  return el('div', { className: 'made', style: { width: MADE + 'px' } }, list?.length && el('button', { type: 'button', tabIndex: -1, onclick: (e) => pop(e.currentTarget, [el('h4', { textContent: t('生成记录') }), ...versions(row)], { width: 300 }) }, cover(list[0]), el('div', {}, list[0].seed.status ?? '', list.length > 1 && el('small', { textContent: '× ' + list.length }))))
}
const versions = (row) => (made.get(row) ?? []).map((v) => el('div', { className: 'version' }, el('button', { type: 'button', title: (v.result ?? v.seed).name, onclick: () => void bohu.ui.open((v.result ?? v.seed).path).catch(say) }, cover(v), el('span', {}, el('b', { textContent: (v.result ?? v.seed).name }), el('small', { textContent: [v.seed.status, new Date(v.seed.mtime).toLocaleString(english ? 'en' : 'zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ') }))), iconOnly('search', '在画布中定位', () => void bohu.ui.locate((v.result ?? v.seed).path).catch(say))))

function pickCell({ r, c }) {
  const row = order[r], column = cols[c], i = picks.findIndex((p) => p.row === row && p.column === column.index)
  checked.clear()
  if (i >= 0) picks.splice(i, 1)
  else if (!rows[row][column.index].trim()) return
  else picks.push({ row, column: column.index })
  at = { r, c }; from = { ...at }; shown = false
  marks()
}
const material = () => picks.map((p) => Csv.material(p.row, columns[p.column], plainText(rows[p.row], columns[p.column])))
/** Pictures of the characters, places and so on that a record links to. They keep a look consistent between shots. */
const linkedPictures = (row, list = columns) => list.filter((c) => c.type === 'link' && !c.back).flatMap((c) => linksIn(rows[row][c.index], c).flatMap((l) => l.row === undefined ? [] : pictureIn(l.table, l.row) ?? []))
function dock() {
  const side = $('dock'), n = picks.length || checked.size
  if (n && side.hidden) void loadPresets()
  side.hidden = !n
  if (!n) return side.replaceChildren()
  put(side, [iconOnly('close', '取消选择', () => { checked.clear(); picks = []; marks(); back() }), el('strong', { textContent: `${t(picks.length ? '已取' : '已选')} ${n} ${t('项')}` }),
    !picks.length && pick([['all', t('整行取材')], ...presetsHere().map((p) => [p.id, p.id.startsWith('builtin:table:') ? t(p.value.name) : p.value.name])], presetNow()?.id ?? 'all', (v) => { book.preset = v; remembered() }, t('取材方式')),
    el('label', { title: t('草稿会记住来自哪一行，不修改表格') }, el('input', { type: 'checkbox', checked: remember, onchange: (e) => { remember = e.target.checked } }), t('关联原表')),
    button('image', '生图', () => void compose('image'), { className: 'main' }), button('film', '生视频', () => void compose('video'), { className: 'main' }), button('chat', '引用到对话', () => refer(picked())),
    iconOnly('more', '更多', (e) => pop(e.currentTarget, [item('copy', '复制', () => void bohu.ui.copy(copied()).then(() => say('已复制所选内容', 'ok'), say)),
      ...(picks.length || locked() ? [] : [item('plus', '创建副本', () => copyRecords(picked())), item('trash', '删除', () => removeRows([...checked]), { data: { bad: true } })])], { width: 170 }))])
}
function copyRecords(list) { const last = Math.max(...list); addRows(last + 1, list.map((r) => [...rows[r]]), order.indexOf(last) + 1); checked.clear(); marks() }
function refer(list) {
  const text = picks.length
    ? `从「${target.name}」按顺序选取了以下内容。\n` + Csv.copyRows([['记录号', '列名', '用途', '内容'], ...material().map((p) => [String(p.row + 1), columns[p.column].label, p.image ? '参考图' : '文字', p.value])]) + '\n'
    : `已选「${target.name}」中的 ${list.length} 条记录（按当前视图顺序，记录号从 1 开始，不含表头）。以下为表格数据。\n` + Csv.copyRows([['记录号', ...columns.map((c) => c.name)], ...list.map((r) => [String(r + 1), ...rows[r]])]) + '\n'
  void bohu.ui.reference(text).catch(say)
}
async function compose(kind) {
  try {
    finish(true)
    const chosen = picked(), free = picks.length > 0
    if (chosen.length > 20) throw Error('每次最多新建 20 份草稿，请减少选择')
    const drafts = free ? [Csv.materialDraft(kind, material())] : chosen.map((row) => {
      try { return Csv.shotDraft(kind, columns, { index: row, cells: columns.map((c) => c.back ? '' : plainText(rows[row], c)) }, presetNow()?.value ?? false) } catch (error) { throw Error(`第 ${row + 1} 条记录：${error.message}`) }
    })
    // The source is recorded together with the version of the file it was read from.
    await flush(); await look()
    const made = drafts.map((draft, i) => {
      const source = !remember ? undefined : free ? index.materials(me(), picks) : index.link(me(), chosen[i])
      const linked = free ? picks.flatMap((p) => linkedPictures(p.row, [columns[p.column]])) : linkedPictures(chosen[i])
      const { askedSeconds, ...rest } = draft
      return { ...rest, refs: [...new Set([...draft.refs.map((r) => toProject(r) ?? (() => { throw Error('参考素材不在项目里：' + r) })()), ...linked])], source }
    })
    await bohu.ui.compose(made)
    if (made.length > 1) { checked.clear(); marks(); void look() }
    const other = drafts.filter((d) => d.askedSeconds)
    if (other.length) say(other.length > 1 ? `${other.length} 个镜头的时长不在 4–15 秒内，已改为最接近的长度` : `表格写的是 ${other[0].askedSeconds} 秒，已改为 ${other[0].duration} 秒`, 'ok')
  } catch (error) { say(error) }
}
/** Records just pointed at. Drawing again within that time keeps them lit. */
const pointed = { rows: new Set(), until: 0 }
function point(focus) {
  if (!started || !doc) { waitingFocus = focus; return }
  const one = focus.record === undefined ? undefined : tableAt(ownPath()).find(focus.record), found = focus.record === undefined ? index.resolve(focus.link) : one === undefined ? [] : [one]
  if (!found.length) return say('表格已经变化，找不到来源记录')
  // Only a table can point at single cells.
  if (!isGrid()) { const table = book.list.find((v) => v.kind === 'grid'); if (table) show(table.id); else { record = found[0]; return panel() } }
  if (found.some((r) => !order.includes(r))) { clearFind(); view.filters = []; view.folded = []; sift() }
  const cell = focus.link?.cells?.[0], c = cell ? cols.findIndex((o) => o.index === cell[1]) : 0
  pointed.rows = new Set(found); pointed.until = Date.now() + 1800
  go(order.indexOf(found[0]), Math.max(0, c))
  for (const r of found) { const node = nodes.get(r); if (node) { delete node.dataset.flash; void node.offsetWidth; node.dataset.flash = '' } }
}

// ---------------------------------------------------------------- start
bohu.on('focus', point)
let looking
bohu.on('folder', () => { clearTimeout(looking); looking = setTimeout(() => { void look(); for (const [path, table] of tables) if (table.state === 'lost') void loadTable(path) }, 250) })
bohu.on('related', (path) => { if (tables.has(path)) void loadTable(path) })
async function refresh() {
  // An unfinished edit goes first. Saving it notices the newer file.
  if (doc !== saved || saving || editing) { stale = true; return }
  stale = false
  const before = revision
  try { await read(true) } catch (error) { return say(error) }
  if (revision !== before) redraw()
}
bohu.on('settings', () => void newSettings())
bohu.on('change', () => void refresh())
void bohu.ready.then(async (context) => {
  target = context.target; readonly = !!context.readonly
  english = /^en/i.test(context.locale); home = (target.path ?? '').split('/').slice(0, -1).join('/')
  try { await read(); await look() } catch (error) { broken = error.message; doc = null }
  started = true
  prepare()
  redraw()
  if (waitingFocus) { point(waitingFocus); waitingFocus = null }
})
