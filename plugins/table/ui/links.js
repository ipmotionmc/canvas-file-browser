// Fields that refer to records of other tables, and the values formulas read through them.
// A cell holds the other file relative to this one, then the record: 角色.csv#R01 or 角色.csv#阿宁.
const tables = new Map()
const ownPath = () => 'project:' + target.path
let own, arriving

/** Finds records by their number, or by name where a table has none. A number stays when the name changes. */
function describe(path, data, columns) {
  const id = shotField(columns), title = titleField(columns), numbers = new Map(), names = new Map(), text = (r, c) => (data[r]?.[c.index] ?? '').trim().split('\n')[0]
  let unique = !!id
  data.forEach((_, r) => {
    const n = id && text(r, id), name = title && text(r, title)
    if (id && (!n || numbers.has(n))) unique = false
    if (n && !numbers.has(n)) numbers.set(n, r)
    if (name && !names.has(name)) names.set(name, r)
  })
  const table = { path, state: 'ready', rows: data, columns, id, title, home: path.replace(/^project:/, '').split('/').slice(0, -1).join('/'), file: path.split('/').at(-1).replace(/^project:/, ''),
    find: (key) => numbers.get(key) ?? names.get(key), name: (r) => (title && text(r, title)) || (id && text(r, id)) || t('未命名'), number: (r) => id && id !== title ? text(r, id) : '', key: (r) => unique ? text(r, id) : (title && text(r, title)) || (id && text(r, id)) || '' }
  for (const c of columns) if (c.type === 'link') c.file ??= fileOf(c, data)
  return table
}
const fileOf = (column, data) => { const n = new Map(); for (const r of data) for (const v of Csv.csvValues(r[column.index])) { const f = Csv.csvLink(v)?.file; if (f) n.set(f, (n.get(f) ?? 0) + 1) } return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] }
/** The table at a project path. It is read once and again when it changes. */
function tableAt(path) {
  if (path === ownPath()) return own ??= describe(path, rows, columns.filter((c) => !c.virtual))
  if (!tables.has(path)) { tables.set(path, { path, state: 'loading', file: path.split('/').at(-1).replace(/^project:/, '') }); void loadTable(path) }
  return tables.get(path)
}
async function loadTable(path) {
  const before = tables.get(path)
  let next
  try {
    const file = await bohu.files.read(path)
    if (file.revision === before?.revision) return
    const data = Csv.csvData(Csv.openCsv(path, file.text))
    next = { ...describe(path, data.rows, Csv.csvColumns(data, { version: 1, columns: [] })), revision: file.revision }
  } catch (error) { if (before?.state === 'lost') return; next = { path, state: 'lost', file: before.file, error: error.message } }
  tables.set(path, next); resolved.clear()
  arrived()
}
/** Another table came in: compute again and draw in place, without closing what is open. */
function arrived() {
  clearTimeout(arriving)
  arriving = setTimeout(() => {
    if (!doc || !started) return
    if (editing || carrying) return arrived()
    const close = closePop, was = shown, spot = [at, from]
    compute(); layout()
    closePop = null; sift(); closePop = close
    ;[at, from] = spot; shown = was && order.length > at.r; if (isGrid()) marks()
    if (record !== null && !$('record').contains(document.activeElement)) panel()
    document.querySelector('.pop')?.refresh?.()
  }, 30)
}

/** One reference, with the record it leads to when there is one. */
function linkTo(value, column, from = home) {
  // The same few records are named again and again, so what they lead to is kept until a table changes.
  const key = value + '\n' + from + '\n' + (column.file ?? '')
  let link = resolved.get(key)
  if (!link) { link = findLink(value, column, from); if (!link.waiting) resolved.set(key, link) }
  return link
}
const resolved = new Map()
function findLink(value, column, from) {
  const link = Csv.csvLink(value) ?? (column.file ? { file: column.file, key: value.trim() } : undefined)
  if (!link) return { value, text: value, lost: true }
  const path = toProject(link.file, from), table = path ? tableAt(path) : undefined
  if (table?.state !== 'ready') return { ...link, value, path, table, text: link.key, lost: !path || table?.state === 'lost', waiting: table?.state === 'loading' }
  const row = table.find(link.key)
  return { ...link, value, path, table, row, text: row === undefined ? link.key : table.name(row), lost: row === undefined }
}
const linksIn = (value, column, from) => !value ? [] : value.includes('|') || value.trim()[0] === '[' ? Csv.csvValues(value).map((v) => linkTo(v, column, from)) : [linkTo(value.trim(), column, from)]
/** What a cell says to a person, for searching, sorting and prompts. */
const plainText = (row, column) => column.type === 'link' ? linksIn(row[column.index], column).map((l) => l.text).join('、') : row[column.index]

/** A name is enough for a person. A shot is a sentence, so its number stands for it where there is little room. */
function shortName(link, compact) {
  const number = link.row === undefined ? '' : link.table.number(link.row)
  return !number || link.text.length <= 8 ? link.text : compact ? number : number + ' ' + link.text
}
function chip(link, { quiet, compact } = {}) {
  return el(quiet ? 'span' : 'button', { className: 'link', tabIndex: -1, title: link.lost ? link.value + ' · ' + t('找不到这条记录') : [shortName(link), link.table?.file].filter(Boolean).join('\n'), data: { lost: link.lost, waiting: link.waiting }, ...(!quiet && { type: 'button', onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || carried) return; e.stopPropagation(); preview(e.currentTarget, link) } }) }, icon('link'), el('span', { textContent: shortName(link, compact) }))
}
/** The linked record at a glance. */
function preview(anchor, link) {
  const { table, row } = link
  if (row === undefined) return pop(anchor, [el('p', { textContent: link.path ? t(link.table?.state === 'lost' ? '找不到表格' : '找不到这条记录') + '：' + link.value : t('关联的表格不在项目里') + '：' + link.value }), link.table?.state === 'ready' && item('open', '打开原表', () => void bohu.ui.open(link.path).catch(say))], { width: 260 })
  const picture = pictureIn(table, row)
  pop(anchor, [picture && el('div', { className: 'cover' }, pictureNode(picture, 320)), el('h3', {}, table.number(row) && el('small', { textContent: table.number(row) }), table.name(row)),
    ...table.columns.filter((c) => c !== table.title && c !== table.id && c.type !== 'attachment' && table.rows[row][c.index].trim()).slice(0, 8).map((c) => el('div', { className: 'fact' }, el('small', { textContent: c.label }), content(table.rows[row][c.index], c, { from: table.home, quiet: true }))),
    el('hr'), item('open', '打开原表', () => void bohu.ui.open(link.path, { record: table.key(row) }).catch(say))], { width: 270, keep: true })
}
const pictureIn = (table, row) => { for (const c of table.columns) if (c.type === 'attachment') { const p = Csv.csvValues(table.rows[row][c.index]).map((r) => toProject(r, table.home)).find((p) => p && Csv.isImageReference(p)); if (p) return p } }

/** Which table a field refers to. Once a cell holds a reference, the cells say it themselves. */
async function pickTable(anchor, column, done) {
  const list = el('div', { className: 'values' }), input = el('input', { type: 'text', placeholder: t('搜索表格'), 'aria-label': t('搜索表格'), oninput: () => draw() })
  let found
  const draw = () => {
    const word = input.value.trim().toLowerCase(), hits = (found ?? []).filter((f) => f.path.toLowerCase().includes(word)).slice(0, 100)
    put(list, [...hits.map((f) => el('button', { type: 'button', style: { width: '100%' }, title: f.path.slice(8), onclick: () => { closePop?.(); book.links[keyOf(column)] = fromProject(f.path); remembered(); settle(); done?.(columns.find((c) => keyOf(c) === keyOf(column))) } }, icon('grid'), el('span', { textContent: f.path === ownPath() ? f.name + ' · ' + t('本表') : f.path.slice(8) }))), found && !hits.length && el('p', { textContent: t('没有匹配的表格') })])
  }
  const { place } = pop(anchor, [el('h4', { textContent: t('关联到哪张表') }), input, list], { width: 280 })
  try { found = await bohu.project.find(['*.csv', '*.tsv']) } catch (error) { found = []; say(error) }
  draw(); place()
}
function chooseLinks(anchor, column, value, set, typed = '', done = back) {
  if (!column.file) return void pickTable(anchor, column, (c) => chooseLinks(anchor.isConnected ? anchor : { left: 200, top: 120, bottom: 140 }, c, value, set, typed, done))
  const path = toProject(column.file), many = () => links.length > 0
  let links = Csv.csvValues(value), focus = 0, options = []
  const reference = (table, row) => (column.file ?? fromProject(path)) + '#' + table.key(row)
  const input = el('input', { type: 'text', placeholder: t('搜索记录'), 'aria-label': t('搜索记录'), value: typed.trim(), oninput: () => { focus = 0; draw() } }), list = el('div', { className: 'values' })
  const save = () => { set(joined(links)); draw() }
  const toggle = (row) => { const table = tableAt(path), i = links.findIndex((v) => { const l = linkTo(v, column); return l.path === path && l.row === row }); i >= 0 ? links.splice(i, 1) : links.push(reference(table, row)); input.value = ''; save(); input.focus() }
  const create = async (name) => { try { const key = await addTo(path, name); links.push(column.file + '#' + key); input.value = ''; save(); input.focus() } catch (error) { say(error) } }
  const draw = () => {
    const table = path ? tableAt(path) : undefined
    if (table?.state !== 'ready') return put(list, [el('p', { textContent: !path ? t('关联的表格不在项目里') : table.state === 'lost' ? t('找不到表格') + '：' + column.file : '…' })])
    const word = input.value.trim().toLowerCase(), on = new Set(links.map((v) => linkTo(v, column)).filter((l) => l.path === path).map((l) => l.row)), lost = links.filter((v) => linkTo(v, column).lost)
    const hits = table.rows.map((_, r) => r).filter((r) => table.key(r) && (!word || (table.name(r) + ' ' + table.number(r)).toLowerCase().includes(word))).sort((a, b) => on.has(b) - on.has(a) || a - b).slice(0, 100)
    options = [...hits.map((r) => () => toggle(r)), ...(word && !table.rows.some((_, r) => table.name(r).toLowerCase() === word) && path !== ownPath() ? [() => void create(input.value.trim())] : [])]
    focus = Math.min(focus, Math.max(0, options.length - 1))
    put(list, [...lost.map((v) => el('button', { type: 'button', style: { width: '100%' }, onclick: () => { links = links.filter((o) => o !== v); save() } }, chip(linkTo(v, column), { quiet: true }), el('em', { textContent: '✕' }))),
      ...hits.map((r, i) => { const picture = pictureIn(table, r); return el('button', { type: 'button', style: { width: '100%' }, data: { on: i === focus }, onclick: options[i] }, picture ? pictureNode(picture, 160) : null, el('span', { textContent: table.name(r) }), table.number(r) && el('small', { textContent: table.number(r) }), chosen(on.has(r))) }),
      options.length > hits.length && el('button', { type: 'button', style: { width: '100%' }, data: { on: focus === hits.length }, onclick: options.at(-1) }, icon('plus'), el('span', { textContent: `${t('新建')}「${input.value.trim()}」` })), !hits.length && !word && el('p', { textContent: t('这张表还没有记录') })])
    list.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest' })
  }
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); focus = (focus + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % Math.max(1, options.length); draw() }
    else if (e.key === 'Enter') { e.preventDefault(); options[focus]?.() }
    else if (e.key === 'Backspace' && !input.value && many()) { links.pop(); save() }
  })
  const { node } = pop(anchor, [el('h4', { textContent: t('来自') + ' ' + column.file }), input, list], { width: 280, onclose: done })
  // Already asked for a table that is not read yet: fill in when it comes.
  node.refresh = draw
  draw()
}
/** Adds a record to the other file, with the next number where it has numbers. */
async function addTo(path, name) {
  const file = await bohu.files.read(path)
  if (!file.utf8) throw Error('目标表格不是 UTF-8 编码，请先打开它转换')
  const other = Csv.openCsv(path, file.text), data = Csv.csvData(other), table = describe(path, data.rows, Csv.csvColumns(data, { version: 1, columns: [] })), values = data.headers.map(() => '')
  if (!table.title) throw Error('目标表格还没有字段')
  if (table.id && table.id !== table.title) values[table.id.index] = nextNumber(data.rows.map((r) => r[table.id.index]))
  values[table.title.index] = name
  const { revision } = await bohu.files.write(path, Csv.csvText(Csv.insertRows(other, data.rows.length, [values])), file.revision), rows = [...data.rows, values]
  tables.set(path, { ...describe(path, rows, table.columns), revision }); resolved.clear()
  arrived()
  return tables.get(path).key(rows.length - 1)
}
function nextNumber(ids) {
  const parts = ids.map((v) => /^(.*?)(\d+)$/.exec(v.trim())).filter(Boolean), last = parts.sort((a, b) => a[2] - b[2]).at(-1)
  return last ? last[1] + String(+last[2] + 1).padStart(last[2].length, '0') : ''
}

// ---------------------------------------------------------------- formulas
/** A cell as a formula sees it: numbers, days and lists instead of text. */
function typed(table, r, column) {
  const v = table.rows[r][column.index] ?? '', text = v.trim()
  if (column.type === 'checkbox') return Csv.isChecked(v)
  if (column.type === 'multiSelect') return Csv.csvValues(v)
  if (column.type === 'attachment') return Csv.csvValues(v).map((ref) => { const p = toProject(ref, table.home); return p ? fromProject(p) : ref })
  if (column.type === 'link') return linksIn(v, column, table.home).map((l) => l.waiting ? wrong('…') : l.text)
  if (!text) return null
  if (column.type === 'number') return Number.isFinite(Number(text)) ? Number(text) : v
  if (column.type === 'percent') return /%$/.test(text) ? Number(text.slice(0, -1)) / 100 : v
  if (column.type === 'date') return asDate(text) ?? v
  return v
}
const compiled = new Map()
const formulaOf = (text) => { if (!compiled.has(text)) { let made; try { made = compileFormula(text) } catch (error) { made = { error } } compiled.set(text, made) } return compiled.get(text) }
/** Reads fields for one round of computing. Results are kept, so a formula that others use runs once. */
function reader() {
  const done = new Map(), running = new Set(), columnsAll = new Map(), backwards = new Map(), byName = new Map(), here = { rows, home }
  const value = (column, r) => {
    if (!column.formula) { if (column.back && column.problems?.has(r)) wrong('#REF!', column.problems.get(r)); return typed(here, r, column) }
    const { id, text } = column.formula, known = done.get(id) ?? done.set(id, []).get(id)
    if (r in known) { const v = known[r]; if (v instanceof FormulaError) throw v; return v }
    const key = id + ' ' + r
    if (running.has(key)) wrong('#CYCLE!', '公式互相引用，无法计算')
    running.add(key)
    try { const f = formulaOf(text); if (f.error) throw f.error; return known[r] = f.run(at(r)) }
    catch (error) { known[r] = error; throw error } finally { running.delete(key) }
  }
  /** Looks a name up once and answers for any record. */
  const reach = (name) => {
    const column = columns.find((c) => c.name === name)
    if (column) return (r) => value(column, r)
    const link = columns.filter((c) => name.startsWith(c.name + '.')).sort((a, b) => b.name.length - a.name.length)[0]
    if (!link) return () => wrong('#REF!', '没有字段「' + name + '」')
    if (link.type !== 'link') return () => wrong('#REF!', '「' + link.name + '」不是关联字段')
    const rest = name.slice(link.name.length + 1), found = new Map()
    return (r) => linksIn(rows[r][link.index], link).flatMap((l) => {
      if (l.waiting) wrong('…')
      if (l.lost) return []
      if (!found.has(l)) { const c = l.table.columns.find((c) => c.name === rest) ?? wrong('#REF!', l.table.file + ' 里没有字段「' + rest + '」'); found.set(l, typed(l.table, l.row, c) ?? []) }
      return found.get(l)
    })
  }
  const field = (name, r) => (byName.get(name) ?? byName.set(name, reach(name)).get(name))(r)
  /** Which records of another table refer to each record here, through one of its fields or any. */
  const referring = (path, name) => {
    const key = path + '\n' + (name ?? '')
    if (backwards.has(key)) return backwards.get(key)
    const table = tableAt(path), here = tableAt(ownPath()), found = new Map(), through = table.columns?.filter((c) => c.type === 'link' && (name === undefined || c.name === name))
    if (table.state === 'loading') wrong('…')
    if (table.state === 'lost') wrong('#REF!', '找不到表格 ' + table.file)
    if (name !== undefined && !table.columns.some((c) => c.name === name)) wrong('#REF!', table.file + ' 里没有字段「' + name + '」')
    for (const c of through) table.rows.forEach((line, r) => { for (const v of Csv.csvValues(line[c.index])) { const l = Csv.csvLink(v), to = l && toProject(l.file, table.home) === ownPath() ? here.find(l.key) : undefined; if (to !== undefined && !found.get(to)?.includes(r)) (found.get(to) ?? found.set(to, []).get(to)).push(r) } })
    backwards.set(key, { table, found })
    return backwards.get(key)
  }
  const kept = new Map(), once = (key, run) => { if (!kept.has(key)) kept.set(key, run()); return kept.get(key) }
  const at = (r) => ({
    once,
    field: (name) => field(name, r),
    all: (name) => { if (!columnsAll.has(name)) columnsAll.set(name, rows.map((_, i) => field(name, i))); return columnsAll.get(name) },
    linked: (file, name) => {
      const path = toProject(file) ?? wrong('#REF!', '「' + file + '」不在项目里'), { table, found } = referring(path), c = name === undefined ? null : table.columns.find((c) => c.name === name) ?? wrong('#REF!', table.file + ' 里没有字段「' + name + '」')
      return (found.get(r) ?? []).flatMap((i) => c ? typed(table, i, c) ?? [] : table.name(i))
    },
  })
  return { value, at, referring }
}
const isError = (value) => /^#[A-Z/0!?]+[!?]$/.test(value)
/** Puts the results behind the real cells of each record. Nothing that writes the file looks there. */
function compute() {
  own = undefined; resolved.clear()
  const list = columns.filter((c) => c.formula), backs = columns.filter((c) => c.back)
  if (!list.length && !backs.length) return false
  const read = reader(), width = real()
  let changed = false
  for (const c of list) c.problems = new Map()
  for (const c of backs) c.problems = new Map()
  rows.forEach((line, r) => {
    line.length = width
    for (const c of backs) {
      let text = ''
      try { const { table, found } = read.referring(toProject(c.back.file) ?? wrong('#REF!', '「' + c.back.file + '」不在项目里'), c.back.field); text = joined((found.get(r) ?? []).map((i) => c.back.file + '#' + table.key(i))) } catch (error) { if (error.code !== '…') { text = error.code ?? '#ERROR!'; c.problems.set(r, error.message) } }
      line.push(text)
    }
  })
  rows.forEach((line, r) => {
    for (const c of list) {
      let text
      try { const v = read.value(c, r); text = Array.isArray(v) ? joined(given([v]).map(asText)) : asText(v) } catch (error) { text = error.code === '…' ? '' : error.code ?? '#ERROR!'; if (text) c.problems.set(r, error.message) }
      line.push(text)
    }
  })
  for (const c of list) {
    const results = rows.map((r) => r[c.index]).filter((v) => !isError(v)), [found] = Csv.csvColumns({ headers: [c.name], rows: results.map((v) => [v]) }, { version: 1, columns: [] })
    if (found.type !== c.type) changed = true
    c.type = found.type; c.options = found.options; delete c.fit
  }
  return changed
}
// ---------------------------------------------------------------- links in both directions
// Only one table holds a link. The other shows it, and a change made there is written where the link is.
let queue = Promise.resolve()
/**
 * Changes cells of another file, one change after the other.
 * @param make gets the table as it is now and returns the cells to write
 */
function otherCells(path, make) {
  const run = queue.then(async () => {
    for (let attempt = 0; ; attempt++) {
      const file = await bohu.files.read(path)
      if (!file.utf8) throw Error('另一张表格不是 UTF-8 编码，请先打开它转换')
      const old = Csv.openCsv(path, file.text), data = Csv.csvData(old), table = describe(path, data.rows, Csv.csvColumns(data, { version: 1, columns: [] }))
      const cells = make(table).filter((c) => data.rows[c.row]?.[c.column] !== undefined && data.rows[c.row][c.column] !== c.value)
      if (!cells.length) return null
      const before = cells.map((c) => ({ ...c, value: data.rows[c.row][c.column] })), next = Csv.setCells(old, cells)
      try {
        const { revision } = await bohu.files.write(path, Csv.csvText(next), file.revision), now = Csv.csvData(next)
        tables.set(path, { ...describe(path, now.rows, Csv.csvColumns(now, { version: 1, columns: [] })), revision }); resolved.clear(); arrived()
        return { path, cells, before }
      } catch (error) { if (attempt > 2 || !/别处修改/.test(error.message)) throw error }
    }
  })
  queue = run.catch(() => {})
  return run
}
/** Runs a change elsewhere as part of what undo takes back. */
function withOther(entry, work) {
  const wait = entry.pending = Promise.all([entry.pending, work.then((done) => { if (done) (entry.others ??= []).push(done) }, (error) => { say(error); arrived() })]).then(() => { if (entry.pending === wait) entry.pending = undefined })
}
const ownTable = () => tableAt(ownPath())
/** Adds or removes references to one record here in the field of the other table. */
function relink(table, field, row, wanted) {
  const column = table.columns.find((c) => c.name === field) ?? wrong('#REF!', table.file + ' 里没有字段「' + field + '」'), here = ownTable(), key = here.key(row)
  const mine = (v) => { const l = Csv.csvLink(v) ?? (column.file ? { file: column.file, key: v.trim() } : null); return !!l && toProject(l.file, table.home) === ownPath() && here.find(l.key) === row }
  return table.rows.flatMap((line, r) => {
    const refs = Csv.csvValues(line[column.index]), has = refs.some(mine), want = wanted.has(table.key(r))
    return has === want ? [] : [{ row: r, column: column.index, value: joined(want ? [...refs, fromProject(ownPath(), table.home) + '#' + key] : refs.filter((v) => !mine(v))) }]
  })
}
function editBack(row, column, value) {
  const path = toProject(column.back.file), table = path && tableAt(path)
  if (table?.state !== 'ready') return say('找不到表格 ' + column.back.file)
  if (!ownTable().key(row)) return say('先给这条记录填写编号或名称，才能关联')
  const wanted = new Set(linksIn(value, column).filter((l) => l.path === path && l.row !== undefined).map((l) => table.key(l.row)))
  // Both ends in the same table: an ordinary edit does it.
  if (path === ownPath()) return edit(relink(table, column.back.field, row, wanted))
  rows[row][column.index] = value
  const entry = { doc, checked: [...checked] }
  undo.push(entry); redo = []
  withOther(entry, otherCells(path, (now) => relink(now, column.back.field, row, wanted)))
  nodes.get(row)?.remove(); nodes.delete(row)
  isGrid() ? render() : drawCards()
  if (record !== null) panel()
  bar()
}
/** What records were called before an edit, where other tables point at them by that name. */
function keysBefore(cells) {
  if (!book.backs.length) return []
  const here = ownTable()
  return [...new Set(cells.filter((c) => c.column === here.id?.index || c.column === here.title?.index).map((c) => c.row))].map((row) => ({ row, key: here.key(row) })).filter((r) => r.key)
}
/** Tables that show up here are known to link here, so their references follow a new name. */
function followNames(renamed) {
  if (!renamed.length) return
  own = undefined; resolved.clear()
  const here = ownTable(), now = new Map(renamed.map(({ row, key }) => [key, here.key(row)]).filter(([a, b]) => b && a !== b)), entry = undo.at(-1)
  if (!now.size) return
  for (const back of book.backs) {
    const path = toProject(back.file)
    if (!path || path === ownPath()) continue
    withOther(entry, otherCells(path, (table) => {
      const column = table.columns.find((c) => c.name === back.field)
      return !column ? [] : table.rows.flatMap((line, r) => {
        const refs = Csv.csvValues(line[column.index]), next = refs.map((v) => { const l = Csv.csvLink(v); return l && toProject(l.file, table.home) === ownPath() && now.has(l.key) ? l.file + '#' + now.get(l.key) : v })
        return next.join('|') === refs.join('|') ? [] : [{ row: r, column: column.index, value: joined(next) }]
      })
    }))
  }
}
const freeField = (name, taken) => { let n = 2, next = name; while (taken.includes(next)) next = name + ' ' + n++; return next }
/** Offers the fields of other tables that point here. */
async function pickBack(anchor, name) {
  const list = el('div', { className: 'values' }, el('p', { textContent: '…' })), { place } = pop(anchor, [el('h4', { textContent: t('哪张表关联到这里') }), list], { width: 300, keep: true })
  let found = []
  try {
    const files = (await bohu.project.find(['*.csv', '*.tsv'])).filter((f) => f.size < 4e6).slice(0, 200)
    await Promise.all(files.filter((f) => f.path !== ownPath()).map((f) => { if (!tables.has(f.path)) tables.set(f.path, { path: f.path, state: 'loading', file: f.name }); return loadTable(f.path) }))
    found = files.flatMap((f) => { const table = tableAt(f.path); return table.state !== 'ready' ? [] : table.columns.filter((c) => c.type === 'link' && c.file && toProject(c.file, table.home) === ownPath()).map((c) => ({ file: fromProject(f.path), field: c.name, base: f.name.replace(/\.[^.]+$/, '') })) })
  } catch (error) { say(error) }
  const shownAlready = (o) => book.backs.some((b) => b.file === o.file && b.field === o.field)
  put(list, found.length ? found.map((o) => el('button', { type: 'button', style: { width: '100%' }, disabled: shownAlready(o), onclick: () => { closePop?.(); addBack(o, name) } }, icon('back'), el('span', { textContent: o.file }), el('small', { textContent: o.field }))) : [el('p', { textContent: t('还没有表格关联到这里。先在那张表里加一个关联字段。') })])
  place()
}
function addBack({ file, field, base }, name) {
  book.backs.push({ id: emptyView().id, name: freeField(name || base, columns.map((c) => c.name)), file, field })
  settle(); remembered()
}
/** The other way round: this table's link field asks for its counterpart over there. */
async function showThere(column) {
  const path = toProject(column.file)
  if (!path) return say('关联的表格不在项目里')
  const base = target.name.replace(/\.[^.]+$/, '')
  if (path === ownPath()) return addBack({ file: target.name, field: column.name, base }, column.name + ' ↩')
  try {
    const table = await (async () => { await loadTable(path); return tableAt(path) })(), kept = await bohu.settings.get(path), value = kept?.value ?? { version: 1, headers: table.columns.map((c) => c.name), types: {}, links: {}, formulas: [], list: [] }, file = fromProject(ownPath(), table.home)
    if (value.backs?.some((b) => b.file === file && b.field === column.name)) return say(`「${table.file}」里已经显示了`, 'ok')
    const name = freeField(base, [...table.columns.map((c) => c.name), ...(value.formulas ?? []).map((f) => f.name), ...(value.backs ?? []).map((b) => b.name)])
    await bohu.settings.set({ ...value, backs: [...(value.backs ?? []), { id: emptyView().id, name, file, field: column.name }] }, kept?.revision ?? null, path)
    say(`「${table.file}」里多了「${name}」字段`, 'ok')
  } catch (error) { say(error) }
}
/** Keeps the counterpart working when a link field gets another name. */
async function renameThere(column, name) {
  const path = column.file && toProject(column.file)
  if (!path || path === ownPath()) { for (const b of book.backs) if (b.field === column.name && toProject(b.file) === ownPath()) b.field = name; return }
  const kept = await bohu.settings.get(path).catch(() => null), backs = kept?.value?.backs
  if (!backs?.some((b) => b.field === column.name && toProject(b.file, path.slice(8).split('/').slice(0, -1).join('/')) === ownPath())) return
  await bohu.settings.set({ ...kept.value, backs: backs.map((b) => b.field === column.name && toProject(b.file, path.slice(8).split('/').slice(0, -1).join('/')) === ownPath() ? { ...b, field: name } : b) }, kept.revision, path).catch(say)
}

/** Writes or changes a formula, with its result for the current record while typing. */
function editFormula(anchor, column, { name = '', beside } = {}) {
  finish(true)
  const label = el('input', { type: 'text', value: column?.name ?? name, placeholder: t('字段名称'), 'aria-label': t('字段名称') }), code = el('textarea', { className: 'code', rows: 3, value: column?.formula.text ?? '', placeholder: '{时长} * 24', spellcheck: false, 'aria-label': t('公式') }), result = el('p', { className: 'result' }), list = el('div', { className: 'values' })
  const row = order[at.r] ?? 0, fields = columns.filter((c) => c !== column).flatMap((c) => [[c.name, iconOf(c)], ...(c.type === 'link' && c.file && toProject(c.file) && tableAt(toProject(c.file)).state === 'ready' ? tableAt(toProject(c.file)).columns.map((o) => [c.name + '.' + o.name, o.type]) : [])])
  const word = () => /(\{[^{}]*|[\p{L}_]+)$/u.exec(code.value.slice(0, code.selectionStart))?.[0] ?? ''
  const insert = (text, back = 0) => { const to = code.selectionStart, from = to - word().length; code.setRangeText(text, from, code.selectionEnd, 'end'); code.selectionEnd = code.selectionStart = from + text.length - back; code.focus(); draw() }
  const problem = () => { try { const f = compileFormula(code.value); if (column && f.fields.includes(column.name)) return '公式不能引用自己'; if (rows.length) { const v = f.run(reader().at(row)); result.textContent = `${t('第')} ${row + 1} ${t('条')}：${(Array.isArray(v) ? v.map(asText).join('、') : asText(v)) || t('空')}` } else result.textContent = '✓'; return '' } catch (error) { return error.code === '…' ? '' : error.message } }
  const draw = () => {
    const text = code.value.trim() ? problem() : ' '
    if (text) result.textContent = text.trim()
    result.toggleAttribute('data-bad', !!text.trim())
    const w = word().replace(/^\{/, '').toLowerCase(), brace = word().startsWith('{'), hits = fields.filter(([n]) => n.toLowerCase().includes(w)), calls = brace ? [] : Object.entries(formulas).filter(([n, f]) => !w || n.toLowerCase().includes(w) || f[4].includes(w))
    // Nothing fits what is being typed, so show everything again.
    const all = !hits.length && !calls.length
    put(list, [el('h4', { textContent: t('字段') }), ...(all ? fields : hits).slice(0, 60).map(([n, type]) => el('button', { type: 'button', style: { width: '100%' }, onclick: () => insert('{' + n + '}') }, icon(type), el('span', { textContent: n }))),
      ...(all ? Object.entries(formulas) : calls).flatMap(([n, f], i, whole) => [f[2] !== whole[i - 1]?.[1][2] && el('h4', { textContent: t(f[2]) }), el('button', { type: 'button', style: { width: '100%' }, title: f[4], onclick: () => insert(n + '()', f[1] ? 1 : 0) }, el('code', { textContent: f[3] }), el('small', { textContent: t(f[4]) }))])])
  }
  const save = () => {
    const text = code.value.trim(), wanted = label.value.trim() || t('公式')
    try { compileFormula(text) } catch (error) { return say(error) }
    if (columns.some((c) => c !== column && c.name === wanted)) return say('已经有名为「' + wanted + '」的字段')
    closePop?.()
    if (column) { if (wanted !== column.name) for (const f of book.formulas) f.text = renameInFormula(f.text, column.name, wanted); Object.assign(book.formulas.find((f) => f.id === column.formula.id), { name: wanted, text }) }
    else { const f = { id: emptyView().id, name: wanted, text }; book.formulas.push(f); if (beside) { const keys = inOrder(columns, view.order).map(keyOf); keys.splice(keys.indexOf(beside) + 1, 0, '=' + f.id); view.order = keys } }
    settle(); remembered()
  }
  code.oninput = code.onclick = code.onkeyup = draw
  code.onkeydown = (e) => { if (e.isComposing) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save() } else if (e.key === 'Tab' && word()) { const first = list.querySelector('button'); if (first) { e.preventDefault(); first.click() } } }
  const { node } = pop(anchor, [label, code, result, list, el('div', { className: 'end' }, el('small', { textContent: t('只在内存中计算，不写入文件') }), button('', '确定', save, { className: 'main' }))], { width: 440, keep: true })
  node.classList.add('formula'); node.refresh = draw
  draw(); (column || name ? code : label).focus()
}
