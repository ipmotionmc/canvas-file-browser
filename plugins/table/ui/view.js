// How a table is shown: types, views, formulas. Kept in the hidden folder beside the file, so it goes along with the
// folder while the file itself stays plain. Which view is open and what is folded belongs to this computer.
const heights = { short: 36, medium: 56, tall: 76, extra: 136 }
const kinds = ['text', 'number', 'percent', 'date', 'checkbox', 'singleSelect', 'multiSelect', 'url', 'attachment', 'link']
const keyOf = (column) => column.back ? '~' + column.back.id : column.formula ? '=' + column.formula.id : column.name + '\n' + (column.occurrence ?? 0)
const layouts = { grid: '表格', board: '看板', gallery: '画廊', calendar: '日历' }
const emptyView = (kind = 'grid', name = '') => ({ id: Math.random().toString(36).slice(2, 10), kind, name, widths: {}, hidden: [], order: [], sorts: [], filters: [], group: undefined, folded: [], frozen: 1, lanes: [], size: 'medium' })
/** All views of one table. What a field holds is the same in each of them, everything else is theirs. */
const newBook = (name) => { const first = emptyView('grid', name); return { types: {}, links: {}, formulas: [], backs: [], active: first.id, list: [first] } }

/** Fields in the order they were dragged to. A new one follows its neighbour in the file. */
function inOrder(columns, order) {
  if (!order.length) return columns
  const list = order.flatMap((k) => columns.find((c) => keyOf(c) === k) ?? [])
  for (const c of columns) if (!list.includes(c)) list.splice(list.indexOf(columns[c.index - 1]) + 1, 0, c)
  return list
}
/** What one cell counts as when values are listed. An empty cell counts too. */
function valuesOf(value, column) {
  if (column.type === 'checkbox') return [Csv.isChecked(value) ? '✓' : '✗']
  if (!/^(multiSelect|attachment|link)$/.test(column.type)) return [value.trim()]
  const list = Csv.csvValues(value)
  return list.length ? list : ['']
}

const viewKey = (path, headers) => { let n = 5381; for (const c of path + '\n' + headers.join('\n')) n = (n * 33 ^ c.codePointAt(0)) >>> 0; return n.toString(36) }
/** Settings of the same table. When its header changed elsewhere, the latest ones that still share half of the fields are used. */
function storedFor(stored, key, path, headers) {
  if (stored[key]) return stored[key].view
  const like = Object.values(stored).filter((s) => s.path === path && alike(s.headers, headers))
  return like.sort((a, b) => b.at - a.at)[0]?.view
}
function toBook(value, name) {
  if (!value) return newBook(name)
  // Before there were several views, the settings of the only one were kept directly.
  if (!Array.isArray(value.list)) { const { types = {}, ...rest } = value, only = { ...emptyView('grid', name), ...rest }; return { types, links: {}, formulas: [], backs: [], active: only.id, list: [only] } }
  const list = value.list.filter((v) => v && layouts[v.kind]).map((v) => ({ ...emptyView(v.kind, name), ...v }))
  const backs = (value.backs ?? []).filter((b) => b?.id && b.file && b.field)
  if (!list.length) return { ...newBook(name), types: value.types ?? {}, links: value.links ?? {}, formulas: value.formulas ?? [], backs }
  return { types: value.types ?? {}, links: value.links ?? {}, ...(value.preset !== undefined || value.story ? { preset: value.preset ?? 'builtin:table:presets/storyboard.json' } : {}), formulas: (value.formulas ?? []).filter((f) => f?.id && typeof f.text === 'string'), backs, list, active: list.some((v) => v.id === value.active) ? value.active : list[0].id }
}
const alike = (theirs, headers) => Array.isArray(theirs) && theirs.filter((h) => headers.includes(h)).length * 2 >= Math.max(1, headers.length)
/** What belongs to the table rather than to the person looking at it. */
const sharedPart = (book, headers) => ({ version: 1, headers, types: book.types, links: book.links, formulas: book.formulas, ...(book.backs.length && { backs: book.backs }), ...(book.preset !== undefined && { preset: book.preset }), list: book.list.map(({ folded, ...view }) => view) })
let stored = {}, storing, lastSave = Promise.resolve(), kept = null
async function loadBook(path, headers, name) {
  stored = await bohu.storage.get('views').catch(() => null) ?? {}
  const key = viewKey(path, headers), mine = storedFor(stored, key, path, headers)
  kept = await bohu.settings.get().catch(() => null)
  if (!kept) {
    // A renamed file left its settings behind. The columns tell which ones they are.
    const lost = (await bohu.settings.lost().catch(() => [])).find((l) => alike(l.value?.headers, headers))
    if (lost) kept = await bohu.settings.adopt(lost.name).catch(() => null)
  }
  if (!Array.isArray(kept?.value?.list)) { if (kept) kept.value = null; return toBook(mine, name) }
  // Another table can leave a field here before this one was ever arranged.
  const book = toBook({ ...kept.value, active: mine?.active, ...(!kept.value.list.length && mine?.list && { list: mine.list, types: mine.types, links: mine.links, formulas: mine.formulas }) }, name)
  for (const view of book.list) view.folded = mine?.list?.find?.((v) => v.id === view.id)?.folded ?? []
  kept.text = JSON.stringify(sharedPart(book, kept.value.headers))
  return book
}
/** @param onConflict someone else changed the settings since they were read */
function storeBook(path, headers, book, onConflict) {
  clearTimeout(storing)
  // One after the other: a second save has to know what the first one wrote.
  storing = setTimeout(() => { lastSave = lastSave.then(async () => {
    const shared = sharedPart(book, headers), text = JSON.stringify(shared)
    if (text !== kept?.text) {
      try { kept = { value: shared, text, revision: (await bohu.settings.set(shared, kept?.revision ?? null)).revision } }
      // A folder that cannot be written keeps its settings on this computer, as below.
      catch (error) { if (/别处修改/.test(error.message)) return onConflict() }
    }
    // Another tab may have stored its own table since.
    stored = await bohu.storage.get('views').catch(() => null) ?? stored
    stored[viewKey(path, headers)] = { view: book, path, headers, at: Date.now() }
    stored = Object.fromEntries(Object.entries(stored).sort((a, b) => b[1].at - a[1].at).slice(0, 200))
    await bohu.storage.set('views', stored).catch(() => {})
  }).catch(() => {}) }, 300)
}
const freshName = (name, list) => { let n = 2, next = name; while (list.some((v) => v.name === next)) next = name + ' ' + n++; return next }

/** The field that names a record, and the short number before it. */
const shotField = (columns) => columns.find((c) => /^(镜号|镜头号|编号|序号|shot(?: id)?|id)$/i.test(c.name.trim()))
const titleField = (columns) => columns.find((c) => c.type !== 'attachment' && /^(名称|标题|选题|姓名|画面(?:描述|内容|与动作)?|name|title)$/i.test(c.name.trim())) ?? columns.find((c) => c.type === 'text' && c !== shotField(columns)) ?? columns[0]
/** Fields a card can be sorted into by dragging, the likeliest first. Prose and numbers that never repeat make no lanes. */
const laneFields = (columns, rows) => columns.filter((c) => !c.virtual && !/multiSelect|attachment|link/.test(c.type) && c !== shotField(columns) && c !== titleField(columns) && (/Select|checkbox/.test(c.type) || kindsOf(c, rows) <= Math.max(3, Math.min(20, rows.length / 2)))).sort((a, b) => laneRank(a, rows) - laneRank(b, rows))
const kindsOf = (c, rows) => new Set(rows.map((r) => r[c.index].trim())).size
const laneRank = (c, rows) => (kindsOf(c, rows) < 2 && c.options?.length < 2 ? 1.5 : 0) + (/^(状态|阶段|进度|status|stage)$/i.test(c.name.trim()) ? 0 : 1) + (c.type === 'singleSelect' ? 0 : c.type === 'checkbox' ? 2 : 4)
/** Lanes keep the order they were put in, and stay when their last card leaves. Records without a value come first, since they wait to be sorted. */
function lanesOf(order, rows, column, saved) {
  const of = (r) => column.type === 'checkbox' ? Csv.isChecked(rows[r][column.index]) ? '✓' : '✗' : rows[r][column.index].trim()
  const found = new Map((column.type === 'checkbox' ? ['✗', '✓'] : saved).filter(Boolean).map((v) => [v, []])), fresh = []
  for (const r of order) { const v = of(r); if (!found.has(v)) { found.set(v, []); fresh.push(v) } found.get(v).push(r) }
  const empty = found.get('')
  found.delete('')
  return { lanes: [...(empty ? [['', empty]] : []), ...found].map(([value, list]) => ({ value, list })), fresh: fresh.filter(Boolean) }
}
/** A moment with a time zone, as programs write it, in local time. Other dates stay as they are. */
function localTime(value) {
  if (!/^\d{4}-\d\d-\d\d[T ].*(?:Z|[+-]\d\d:?\d\d)$/.test(value.trim())) return value
  const d = new Date(value.trim()), two = (n) => String(n).padStart(2, '0')
  return Number.isNaN(+d) ? value : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}
const dayOf = (value) => { const p = dateParts(localTime(value)); return p ? [p[1], p[2].padStart(2, '0'), p[3].padStart(2, '0')].join('-') : '' }
/** Writes a day the way the table already writes its dates. A time after it is kept. */
function writeDay(day, value, sample) {
  if (!day) return ''
  if (localTime(value) !== value) { const d = new Date(value.trim()), [y, m, n] = day.split('-').map(Number); d.setFullYear(y, m - 1, n); return d.toISOString() }
  const like = dateParts(value) ? value.trim() : sample?.trim() || '2000-01-01', [y, m, d] = day.split('-'), s = dateParts(like), rest = dateParts(value)?.[4]?.replace(/^日/, '') ?? ''
  const padded = s[2].length > 1 || !/[/.]/.test(like), n = (v) => padded ? v : String(+v)
  return (like.includes('年') ? `${y}年${+m}月${+d}日` : [y, n(m), n(d)].join(like[4])) + rest
}
/** Whole weeks from Monday that cover a month. */
function monthDays(month) {
  const [y, m] = month.split('-').map(Number), first = new Date(y, m - 1, 1), start = 1 - (first.getDay() + 6) % 7, count = Math.ceil((new Date(y, m, 0).getDate() + 1 - start) / 7) * 7
  return Array.from({ length: count }, (_, i) => { const d = new Date(y, m - 1, start + i); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-') })
}

const pen = document.createElement('canvas').getContext('2d')
function textWidth(text, bold) { pen.font = (bold ? '500 12px ' : '13px ') + getComputedStyle(document.body).fontFamily; return pen.measureText(text).width }
/** Wide enough for most values. A few very long ones wrap instead of widening everything. */
function fitWidth(column, rows, lines) {
  const head = textWidth(column.label, true) + 108, fit = (n, low, high) => Math.round(Math.min(high, Math.max(low, n, Math.min(head, 220))))
  if (column.type === 'checkbox') return fit(0, 100, 220)
  const values = rows.slice(0, 200).map((r) => r[column.index]).filter(Boolean)
  if (column.type === 'attachment') return fit(Math.min(3, Math.max(1, ...values.map((v) => Csv.csvValues(v).length))) * 119 + 17, 110, 380)
  if (column.type === 'percent') return fit(130, 110, 220)
  if (column.type === 'url') return fit(200, 120, 220)
  if (column.type === 'date' && values.length) return fit(textWidth(localTime(values[0])) + 26, 100, 220)
  if (column.type === 'link') { const n = values.map((v) => linksIn(v, column).reduce((w, l) => w + textWidth(shortName(l, true)) + 36, 0)).sort((a, b) => a - b); return fit((n[Math.floor(n.length * .9)] ?? 90) + 22, 110, 300) }
  const wide = values.map((v) => column.type === 'multiSelect' ? Csv.csvValues(v).reduce((n, tag) => n + textWidth(tag) + 20, 0)
    : Math.max(...v.slice(0, 600).split('\n').map((line) => textWidth(line)))).sort((a, b) => a - b)
  const usual = wide[Math.floor(wide.length * .9)] ?? 90
  if (column.type === 'text') return fit((usual > 260 ? Math.max(260, usual / Math.max(1, lines - .5)) : usual) + 26, 88, 340)
  return fit(usual + (/Select$/.test(column.type) ? 40 : 26), 88, 280)
}
function fitHeight(columns, rows) {
  if (columns.some((c) => c.type === 'attachment' && rows.some((r) => r[c.index].trim()))) return 'tall'
  const longest = Math.max(0, ...columns.filter((c) => c.type === 'text').map((c) => {
    const lengths = rows.slice(0, 200).map((r) => r[c.index].length + 25 * (r[c.index].trim().split('\n').length - 1)).sort((a, b) => a - b)
    return lengths[Math.floor(lengths.length * .8)] ?? 0
  }))
  return longest > 70 ? 'tall' : longest > 24 ? 'medium' : 'short'
}

const dateParts = (value) => /^(\d{4})\D+(\d{1,2})\D+(\d{1,2})(\D.*)?$/.exec(value.trim())
const sortable = (value, type) => type === 'number' || type === 'percent' ? (Number.isFinite(parseFloat(value)) ? parseFloat(value) : null)
  : type === 'date' && dateParts(value) ? dateParts(value).slice(1, 4).map((n) => n.padStart(4, '0')).join('') + (dateParts(value)[4] ?? '') : value
function compare(a, b, type) {
  const x = sortable(a, type), y = sortable(b, type)
  return typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? a).localeCompare(String(y ?? b), 'zh-CN', { numeric: true })
}
const tests = {
  has: ['包含', (v, w) => v.toLowerCase().includes(w.toLowerCase())], not: ['不包含', (v, w) => !v.toLowerCase().includes(w.toLowerCase())],
  is: ['是', (v, w) => v.trim() === w.trim()], isnt: ['不是', (v, w) => v.trim() !== w.trim()],
  more: ['大于', (v, w, type) => !!v.trim() && compare(v, w, type) > 0], less: ['小于', (v, w, type) => !!v.trim() && compare(v, w, type) < 0],
  empty: ['为空', (v) => !v.trim()], full: ['不为空', (v) => !!v.trim()],
}
const testsFor = (type) => ({ number: ['is', 'isnt', 'more', 'less', 'empty', 'full'], percent: ['is', 'more', 'less', 'empty', 'full'], date: ['is', 'more', 'less', 'empty', 'full'],
  singleSelect: ['is', 'isnt', 'empty', 'full'], multiSelect: ['has', 'not', 'empty', 'full'], checkbox: ['is', 'isnt'], attachment: ['full', 'empty', 'has'], link: ['has', 'not', 'empty', 'full'] })[type] ?? ['has', 'not', 'is', 'isnt', 'empty', 'full']
const testLabel = (test, type) => type === 'date' && test === 'more' ? '晚于' : type === 'date' && test === 'less' ? '早于' : tests[test][0]

/** Row numbers in the order shown. An unfinished condition filters nothing. */
function arrange(rows, columns, view, find, textOf = (row, c) => row[c.index]) {
  const by = new Map(columns.map((c) => [keyOf(c), c]))
  const rules = view.filters.flatMap((f) => {
    const c = by.get(f.column)
    if (c && f.test === 'in') return [(r) => valuesOf(r[c.index], c).some((v) => f.value.includes(v))]
    if (!c || !tests[f.test] || (!['empty', 'full'].includes(f.test) && !f.value)) return []
    if (c.type === 'checkbox') return [(r) => Csv.isChecked(r[c.index]) === (f.value === 'yes') === (f.test === 'is')]
    if (c.type === 'multiSelect' && c.options.includes(f.value)) return [(r) => Csv.csvValues(r[c.index]).includes(f.value) === (f.test === 'has')]
    return [(r) => tests[f.test][1](textOf(r, c), f.value ?? '', c.type)]
  })
  const shown = columns.filter((c) => !view.hidden.includes(keyOf(c)))
  let order = rows.map((_, i) => i).filter((i) => rules.every((rule) => rule(rows[i])) && (!find || shown.some((c) => textOf(rows[i], c).toLowerCase().includes(find))))
  const sorts = view.sorts.flatMap((s) => by.get(s.column) ? [{ ...s, field: by.get(s.column) }] : [])
  if (sorts.length) order = order.sort((a, b) => {
    for (const { field, down } of sorts) {
      const x = textOf(rows[a], field), y = textOf(rows[b], field)
      if (!x.trim() !== !y.trim()) return x.trim() ? -1 : 1
      const n = compare(x, y, field.type)
      if (n) return down ? -n : n
    }
    return a - b
  })
  return order
}
