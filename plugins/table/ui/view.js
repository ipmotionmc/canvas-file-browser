// How a table is shown on this computer: types, widths, filters. It never becomes part of the project.
const heights = { short: 36, medium: 56, tall: 76, extra: 136 }
const kinds = ['text', 'number', 'percent', 'date', 'checkbox', 'singleSelect', 'multiSelect', 'url', 'attachment']
const keyOf = (column) => column.name + '\n' + (column.occurrence ?? 0)
const emptyView = () => ({ types: {}, widths: {}, hidden: [], order: [], sorts: [], filters: [], group: undefined, folded: [], frozen: 1 })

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
  if (column.type !== 'multiSelect' && column.type !== 'attachment') return [value.trim()]
  const list = Csv.csvValues(value)
  return list.length ? list : ['']
}

let views = {}
const viewKey = (path, headers) => { let n = 5381; for (const c of path + '\n' + headers.join('\n')) n = (n * 33 ^ c.codePointAt(0)) >>> 0; return n.toString(36) }
async function loadView(key) { views = await bohu.storage.get('views').catch(() => null) ?? {}; return { ...emptyView(), ...views[key]?.view } }
let storing
function storeView(key, view) {
  clearTimeout(storing)
  storing = setTimeout(async () => {
    // Another tab may have stored its own table since.
    views = await bohu.storage.get('views').catch(() => null) ?? views
    views[key] = { view, at: Date.now() }
    const recent = Object.entries(views).sort((a, b) => b[1].at - a[1].at).slice(0, 200)
    await bohu.storage.set('views', views = Object.fromEntries(recent)).catch(() => {})
  }, 300)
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
  const wide = values.map((v) => column.type === 'multiSelect' ? Csv.csvValues(v).reduce((n, tag) => n + textWidth(tag) + 20, 0)
    : Math.max(...v.slice(0, 600).split('\n').map((line) => textWidth(line)))).sort((a, b) => a - b)
  const usual = wide[Math.floor(wide.length * .9)] ?? 90
  if (column.type === 'text') return fit((usual > 260 ? Math.max(260, usual / Math.max(1, lines - .5)) : usual) + 26, 88, 340)
  return fit(usual + (/Select$/.test(column.type) ? 40 : 26), 88, 280)
}
function fitHeight(columns, rows) {
  if (columns.some((c) => c.type === 'attachment' && rows.some((r) => r[c.index].trim()))) return 'tall'
  const longest = Math.max(0, ...columns.filter((c) => c.type === 'text').map((c) => {
    const lengths = rows.slice(0, 200).map((r) => r[c.index].length).sort((a, b) => a - b)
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
  singleSelect: ['is', 'isnt', 'empty', 'full'], multiSelect: ['has', 'not', 'empty', 'full'], checkbox: ['is', 'isnt'], attachment: ['full', 'empty', 'has'] })[type] ?? ['has', 'not', 'is', 'isnt', 'empty', 'full']
const testLabel = (test, type) => type === 'date' && test === 'more' ? '晚于' : type === 'date' && test === 'less' ? '早于' : tests[test][0]

/** Row numbers in the order shown. An unfinished condition filters nothing. */
function arrange(rows, columns, view, find) {
  const by = new Map(columns.map((c) => [keyOf(c), c]))
  const rules = view.filters.flatMap((f) => {
    const c = by.get(f.column)
    if (c && f.test === 'in') return [(r) => valuesOf(r[c.index], c).some((v) => f.value.includes(v))]
    if (!c || !tests[f.test] || (!['empty', 'full'].includes(f.test) && !f.value)) return []
    if (c.type === 'checkbox') return [(r) => Csv.isChecked(r[c.index]) === (f.value === 'yes') === (f.test === 'is')]
    if (c.type === 'multiSelect' && c.options.includes(f.value)) return [(r) => Csv.csvValues(r[c.index]).includes(f.value) === (f.test === 'has')]
    return [(r) => tests[f.test][1](r[c.index], f.value ?? '', c.type)]
  })
  const shown = columns.filter((c) => !view.hidden.includes(keyOf(c)))
  let order = rows.map((_, i) => i).filter((i) => rules.every((rule) => rule(rows[i])) && (!find || shown.some((c) => rows[i][c.index].toLowerCase().includes(find))))
  const sorts = view.sorts.flatMap((s) => by.get(s.column) ? [{ ...s, field: by.get(s.column) }] : [])
  if (sorts.length) order = order.sort((a, b) => {
    for (const { field, down } of sorts) {
      const x = rows[a][field.index], y = rows[b][field.index]
      if (!x.trim() !== !y.trim()) return x.trim() ? -1 : 1
      const n = compare(x, y, field.type)
      if (n) return down ? -n : n
    }
    return a - b
  })
  return order
}
