// The views besides the table: a board, a gallery and a calendar, and the tabs that switch between all of them.
// They show the records of the current order and change cells through edit(), so undo and saving work the same.
const PAGE = 60, sizes = { small: 180, medium: 240, large: 340 }
let carrying = false, carried = false, months = {}, pageCounts = new Map(), watcher

// ---------------------------------------------------------------- tabs
function tabs(ready) {
  $('another').disabled = !ready
  if (carrying) return
  put($('views'), book.list.map((v) => {
    const on = v.id === view.id
    return el('button', { type: 'button', role: 'tab', 'aria-selected': String(on), title: v.name, data: { view: v.id }, onclick: (e) => { if (carried) return; on ? viewMenu(e.currentTarget, v) : show(v.id) },
      ondblclick: (e) => nameView($('views').querySelector(`[data-view="${v.id}"]`), v), oncontextmenu: (e) => { e.preventDefault(); if (!on) show(v.id); viewMenu($('views').querySelector(`[data-view="${v.id}"]`), v) }, onpointerdown: (e) => moveTab(e, v) },
      icon(v.kind), el('span', { textContent: v.name }), on && icon('down'))
  }))
}
function show(id) {
  finish(true)
  view = book.list.find((v) => v.id === id) ?? book.list[0]
  book.active = view.id
  if (record !== null) { record = null; panel() }
  picks = []; checked.clear(); at = { r: 0, c: 0 }; from = { ...at }; pageCounts.clear()
  grid.scrollTop = grid.scrollLeft = 0
  for (const c of columns) delete c.fit
  remembered(); layout(); sift()
  $('cards').scrollTop = $('cards').scrollLeft = 0
  $('views').querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
/** A new view starts with what suits its kind. Cards show a few fields, the rest are one click away. */
function makeView(kind) {
  const v = emptyView(kind, freshName(t(layouts[kind]), book.list))
  if (kind === 'grid') return v
  const always = [titleField(columns), shotField(columns), kind === 'board' && defaultLane(), bestCover(columns)]
  // Labels and short words say more on a card than numbers do.
  const rank = (c) => /Select|link|checkbox/.test(c.type) ? 0 : c.type === 'text' ? c.index / 100 + 1 : /date|percent/.test(c.type) ? 3 : c.type === 'attachment' ? 9 : 4
  const facts = columns.filter((c) => !always.includes(c) && c.type !== 'attachment').sort((a, b) => rank(a) - rank(b)).slice(0, kind === 'board' ? 3 : 4)
  v.hidden = columns.filter((c) => !always.includes(c) && !facts.includes(c)).map(keyOf)
  return v
}
function addView(anchor) {
  finish(true)
  pop(anchor, Object.entries(layouts).map(([kind, label]) => item(kind, label, () => { const v = makeView(kind); book.list.push(v); show(v.id) })), { width: 160 })
}
function viewMenu(anchor, v) {
  finish(true)
  const remove = button('trash', '删除视图', () => {
    // It only drops settings, but there is no way back, so it takes a second click.
    if (remove.dataset.sure === undefined) { remove.dataset.sure = ''; remove.lastChild.textContent = t('再点一次删除'); return }
    const i = book.list.indexOf(v)
    book.list.splice(i, 1); closePop?.(); show((book.list[i] ?? book.list[i - 1]).id)
  }, { data: { bad: true } })
  pop(anchor, [item('text', '重命名', () => nameView($('views').querySelector(`[data-view="${v.id}"]`), v)), item('copy', '创建副本', () => { const next = { ...structuredClone(v), id: emptyView().id, name: freshName(v.name, book.list) }; book.list.splice(book.list.indexOf(v) + 1, 0, next); show(next.id) }),
    book.list.length > 1 && el('hr'), book.list.length > 1 && remove], { width: 170 })
}
function ask(anchor, value, label, done) {
  const save = () => { const text = input.value.trim(); closePop?.(); if (text) done(text) }
  const input = el('input', { type: 'text', value, 'aria-label': t(label), placeholder: t(label), maxLength: 60, onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save() } } })
  pop(anchor, [input, el('div', { className: 'end' }, button('', '确定', save, { className: 'main' }))], { width: 220 })
  input.select()
}
const nameView = (anchor, v) => ask(anchor, v.name, '视图名称', (name) => { v.name = name; remembered(); bar() })

/**
 * Drag after a few pixels, so a click stays a click. Escape puts everything back.
 * @param over called with the pointer position, returns what is under it
 */
function carry(e, { begin, over, drop, scroll }) {
  if (e.button || e.pointerType === 'touch' || (e.target.closest('button,input') && !e.currentTarget.matches('button'))) return
  const x0 = e.clientX, y0 = e.clientY, area = e.currentTarget.getBoundingClientRect()
  let ghost, target, last, frame, home
  const edge = () => {
    for (const node of scroll?.(last) ?? []) {
      const b = node.getBoundingClientRect(), pull = (p, a, z) => p > z - 46 ? Math.min(16, (p - z + 46) / 3) : p < a + 46 ? -Math.min(16, (a + 46 - p) / 3) : 0
      node.scrollLeft += pull(last.clientX, b.left, b.right); node.scrollTop += pull(last.clientY, b.top, b.bottom)
    }
    frame = requestAnimationFrame(edge)
  }
  const move = (m) => {
    last = m
    if (!ghost) {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return
      closePop?.(); carrying = true
      home = begin?.()
      ghost = home?.ghost ?? el('span', { hidden: true })
      document.body.append(ghost)
      if (scroll) frame = requestAnimationFrame(edge)
    }
    ghost.style.transform = `translate(${m.clientX - x0 + area.left}px, ${m.clientY - y0 + area.top}px)`
    target = over(m, target)
  }
  const stop = (u) => {
    if (u.type === 'keydown') { if (u.key !== 'Escape' || !ghost) return; u.preventDefault(); u.stopPropagation() }
    removeEventListener('pointermove', move); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop); removeEventListener('keydown', stop, true)
    cancelAnimationFrame(frame)
    if (!ghost) return
    ghost.remove(); carrying = false; carried = true
    // The click that follows a drag is part of it.
    setTimeout(() => { carried = false })
    drop(u.type === 'pointerup' ? target : undefined, u.type !== 'pointerup')
  }
  addEventListener('pointermove', move); addEventListener('pointerup', stop); addEventListener('pointercancel', stop); addEventListener('keydown', stop, true)
}
/** Reorders neighbours in the page while one of them is dragged. The caller reads the result from the page. */
function slide(node, m, selector) {
  for (const other of node.parentElement.querySelectorAll(':scope > ' + selector)) {
    if (other === node) continue
    const b = other.getBoundingClientRect(), after = !!(node.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING)
    if (after ? m.clientX > b.left + b.width / 2 : m.clientX < b.left + b.width / 2) { after ? other.after(node) : other.before(node); if (!after) return }
  }
}
function moveTab(e, v) {
  const node = e.currentTarget
  carry(e, { begin: () => { node.dataset.moving = '' }, over: (m) => slide(node, m, 'button'), drop: (_, cancelled) => {
    if (!cancelled) { const ids = [...$('views').children].map((n) => n.dataset.view); book.list.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)); remembered() }
    bar()
  } })
}

// ---------------------------------------------------------------- cards
const byKey = (k) => columns.find((c) => keyOf(c) === k)
const laneColumn = () => { const c = byKey(view.lane); return c && !c.virtual && !/multiSelect|attachment|link/.test(c.type) ? c : defaultLane() }
const defaultLane = () => laneFields(columns, rows).find((c) => /Select|checkbox/.test(c.type))
/** Clips and pictures that differ from row to row show the shot. The same portrait everywhere does not. */
function bestCover(list) {
  const kinds = (c) => new Set(rows.map((r) => Csv.csvValues(r[c.index]).find((v) => !isSound(v))).filter(Boolean)).size
  return list.filter((c) => c.type === 'attachment').map((c) => [c, kinds(c)]).sort((a, b) => b[1] - a[1])[0]?.[0]
}
const dateColumn = () => { const c = byKey(view.date); return c?.type === 'date' ? c : columns.find((c) => c.type === 'date') }
const coverColumn = () => view.cover === 'none' ? undefined : byKey(view.cover) ?? bestCover(columns.filter((c) => !view.hidden.includes(keyOf(c))))
/** The picture of a record: its own first, otherwise the newest one made from it. */
function pictureOf(row, column = coverColumn()) {
  if (view.cover === 'none') return null
  const own = column && Csv.csvValues(rows[row][column.index]).map((r) => toProject(r)).find((p) => p && !isSound(p) && Csv.isMediaReference(p))
  const result = made.get(row)?.find((v) => v.result)?.result
  return own ?? (view.cover && view.cover !== 'auto' ? null : result ? result.path : null)
}
/** Covers take the shape most pictures have, so portrait clips are not cut down to a forehead. */
const coverShapes = new Map()
function measureCover(img) {
  const seen = coverShapes.get(view.id) ?? coverShapes.set(view.id, { tall: 0, all: 0 }).get(view.id)
  seen.all++; if (img.naturalHeight > img.naturalWidth * 1.1) { seen.tall++; img.dataset.tall = '' }
  $('cards').toggleAttribute('data-tall', seen.tall * 2 > seen.all)
}
const pictureNode = (path, size) => el('img', { src: bohu.thumb(path, size), alt: '', loading: 'lazy', draggable: false, onload: (e) => { if (e.target.closest('.card')) measureCover(e.target) }, onerror: (e) => e.target.replaceWith(icon(isClip(path) ? 'film' : 'image')) })
function nameOf(row) {
  const title = titleField(columns), shot = shotField(columns)
  return [shot && shot !== title && rows[row][shot.index].trim(), rows[row][title.index].trim().split('\n')[0] || t('未命名')]
}
function opened(e, row) {
  if (carried || e.target.closest('.check')) return
  if (mac ? e.metaKey : e.ctrlKey) { checked.has(row) ? checked.delete(row) : checked.add(row); return marks() }
  record = row; panel()
}
function cardNode(row, { covers, labels }) {
  const [shot, name] = nameOf(row), picture = covers && pictureOf(row), skip = [titleField(columns), shotField(columns), covers && coverColumn(), view.kind === 'board' && laneColumn()]
  const facts = cols.filter((c) => !skip.includes(c) && (rows[row][c.index].trim() || c.type === 'checkbox')), list = made.get(row)
  const node = el('div', { className: 'card', tabIndex: 0, role: 'button', 'aria-label': [shot, name].filter(Boolean).join(' '), data: { row }, onclick: (e) => opened(e, row), oncontextmenu: (e) => { e.preventDefault(); cellMenu(e, order.indexOf(row), true) },
    onkeydown: (e) => { if (e.target === node && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); record = row; panel() } } },
    el('input', { type: 'checkbox', className: 'check', tabIndex: -1, checked: checked.has(row), 'aria-label': t('已选') + ' ' + (row + 1), onchange: (e) => { e.target.checked ? checked.add(row) : checked.delete(row); marks() } }),
    covers && el('div', { className: 'cover' }, picture ? pictureNode(picture, view.kind === 'gallery' && view.size === 'large' ? 640 : 320) : icon('image')),
    el('div', { className: 'in' }, el('h6', {}, shot && el('small', { textContent: shot }), name),
      ...facts.map((c) => el('div', { className: 'fact', title: c.label }, (labels || /checkbox|number|percent|date/.test(c.type)) && el('small', { textContent: c.label }), content(rows[row][c.index], c, { size: 160, find, quiet: view.kind === 'board', compact: true, problem: c.problems?.get(row) }))),
      list?.length > 0 && !view.noRecords && el('div', { className: 'was' }, list[0].result ? pictureNode(list[0].result.path, 160) : icon(list[0].seed.seed.kind === 'video' ? 'film' : 'image'), [list[0].seed.status, list.length > 1 && '× ' + list.length].filter(Boolean).join(' '))))
  node.toggleAttribute('data-checked', checked.has(row))
  return node
}
/** Adds nodes as they come near, so ten thousand cards cost no more than a hundred. */
function pages(parent, list, make, name, before) {
  let n = 0
  const more = (to) => { const next = list.slice(n, to).map(make); n = Math.min(to, list.length); before ? before.before(...next) : parent.append(...next); pageCounts.set(name, n) }
  more(Math.max(PAGE, pageCounts.get(name) ?? 0))
  if (n >= list.length) return
  const end = el('div', { className: 'more' })
  end.next = () => { watcher.unobserve(end); more(n + PAGE); if (n < list.length) { before ? before.before(end) : parent.append(end); watcher.observe(end) } else end.remove() }
  before ? before.before(end) : parent.append(end)
  watcher.observe(end)
}
/** Draws the current view again in place, keeping how far everything was scrolled. */
function drawCards(none = !order.length && rows.length > 0) {
  if (carrying) return
  const box = $('cards'), scrolled = [box.scrollLeft, box.scrollTop], lanes = new Map([...box.querySelectorAll('.lane')].map((l) => [l.dataset.lane, l.children[1]?.scrollTop])), focused = box.contains(document.activeElement) && document.activeElement.closest('[data-row]')?.dataset.row
  watcher?.disconnect()
  watcher = new IntersectionObserver((seen) => { for (const e of seen) if (e.isIntersecting) e.target.next?.() }, { rootMargin: '300px' })
  if (none && view.kind !== 'calendar') box.replaceChildren(el('div', { className: 'ask' }, icon('search'), el('strong', { textContent: t('没有匹配的记录') }), button('', '清除筛选和搜索', clearFilters)))
  else put(box, [view.kind === 'board' ? board() : view.kind === 'calendar' ? calendar(box) : gallery()])
  const seen = coverShapes.get(view.id)
  box.toggleAttribute('data-tall', !!seen && seen.tall * 2 > seen.all)
  box.style.setProperty('--fit', view.whole ? 'contain' : 'cover')
  ;[box.scrollLeft, box.scrollTop] = scrolled
  for (const lane of box.querySelectorAll('.lane')) if (lanes.get(lane.dataset.lane)) lane.children[1].scrollTop = lanes.get(lane.dataset.lane)
  if (focused !== undefined && focused !== false) box.querySelector(`[data-row="${focused}"]`)?.focus({ preventScroll: true })
}
const hasCovers = () => { const c = coverColumn(); return view.cover !== 'none' && (c ? order.some((r) => pictureOf(r, c)) : order.some((r) => pictureOf(r))) }
const newRecord = (values = {}) => addRows(rows.length, [columns.map((c) => values[c.index] ?? '')])

function gallery() {
  const node = el('div', { className: 'gallery', style: { '--card': sizes[view.size] + 'px' } }), covers = hasCovers(), add = !locked() && button('plus', '添加记录', () => newRecord(), { className: 'new' })
  if (add) node.append(add)
  pages(node, order, (row) => cardNode(row, { covers, labels: true }), 'gallery', add || undefined)
  return node
}

// ---------------------------------------------------------------- board
function board() {
  const column = laneColumn()
  if (!column) return el('div', { className: 'ask' }, icon('board'), el('strong', { textContent: t('看板按一个字段把记录分成几列。') }), el('div', { className: 'choices' }, !locked() && !columns.some((c) => c.name === t('状态')) && button('plus', '新建「状态」字段', addStatus, { className: 'main' }),
    ...laneFields(columns, rows).slice(0, 6).map((c) => { const b = button(c.type, '', () => { view.lane = keyOf(c); applyView() }); b.append(el('span', { textContent: c.label })); return b })))
  const { lanes, fresh } = lanesOf(order, rows, column, view.lanes), covers = hasCovers()
  if (fresh.length) { view.lanes = [...view.lanes, ...fresh]; remembered() }
  const free = !locked()
  return el('div', { className: 'board' }, ...lanes.map(({ value, list }) => {
    const body = el('div'), lane = el('section', { className: 'lane', data: { lane: value }, 'aria-label': value || t('空') },
      el('header', { onpointerdown: (e) => moveLane(e, value) }, value ? column.type === 'checkbox' ? el('strong', { textContent: column.label + ' ' + value }) : tag(value) : el('strong', { textContent: t('空') }), el('small', { textContent: list.length }), el('b'),
        free && value && column.type !== 'checkbox' && iconOnly('more', '更多', (e) => laneActions(e.currentTarget, column, value, list)), free && iconOnly('plus', '添加记录', () => newRecord({ [column.index]: laneValue(column, value) }))), body)
    pages(body, list, (row) => { const node = cardNode(row, { covers }); if (free) node.onpointerdown = (e) => moveCard(e, row, column); return node }, 'lane:' + value)
    return lane
  }), free && column.type === 'singleSelect' && el('section', { className: 'lane fresh' }, button('plus', '新建分组', (e) => ask(e.currentTarget, '', '分组名称', (name) => { if (!view.lanes.includes(name)) view.lanes.push(name); if (!column.options.includes(name)) column.options.push(name); applyView() }))))
}
/** The usual start for a table without one: a field for the state of each record, and three lanes. */
function addStatus() {
  const name = t('状态'), at = real()
  book.types[name + '\n0'] = 'singleSelect'
  view.lane = name + '\n0'; view.lanes = [t('未开始'), t('进行中'), t('已完成')]
  try { reshape(Csv.insertColumn(doc, at, name)) } catch (error) { say(error) }
}
const laneValue = (column, value) => column.type !== 'checkbox' ? value : value === '✓' ? toggled(column, '') : toggled(column, 'true')
function moveCard(e, row, column) {
  const node = e.currentTarget, many = checked.has(row) ? picked() : [row]
  carry(e, {
    begin: () => {
      const ghost = node.cloneNode(true)
      ghost.classList.add('carried'); ghost.style.width = node.offsetWidth + 'px'; ghost.style.overflow = 'visible'
      if (many.length > 1) ghost.append(el('span', { className: 'n', textContent: many.length }))
      for (const r of many) $('cards').querySelector(`.card[data-row="${r}"]`)?.setAttribute('data-moving', '')
      return { ghost }
    },
    over: (m, last) => { const lane = document.elementFromPoint(m.clientX, m.clientY)?.closest('.lane[data-lane]'); if (lane !== last) { last?.removeAttribute('data-over'); lane?.setAttribute('data-over', '') } return lane },
    scroll: (m) => [$('cards'), document.elementFromPoint(m.clientX, m.clientY)?.closest('.lane > div')].filter(Boolean),
    drop: (lane) => { const value = lane && laneValue(column, lane.dataset.lane); if (lane) edit(many.map((r) => ({ row: r, column: column.index, value }))); drawCards() },
  })
}
function moveLane(e, value) {
  const node = e.currentTarget.parentElement
  if (!value || laneColumn().type === 'checkbox') return
  carry(e, { begin: () => { node.dataset.moving = '' }, over: (m) => slide(node, m, '.lane:not(.fresh, [data-lane=""])'), scroll: () => [$('cards')], drop: (_, cancelled) => {
    if (!cancelled) { view.lanes = [...$('cards').querySelectorAll('.lane[data-lane]')].map((n) => n.dataset.lane).filter(Boolean); remembered() }
    drawCards()
  } })
}
function laneActions(anchor, column, value, list) {
  const all = rows.flatMap((r, i) => r[column.index].trim() === value ? [i] : [])
  pop(anchor, [item('text', '重命名', () => ask($('cards').querySelector(`[data-lane="${CSS.escape(value)}"]`), value, '分组名称', (name) => {
    if (name === value) return
    // Every board keeps the place of the lane under its new name.
    for (const v of book.list) v.lanes = [...new Set(v.lanes.map((l) => l === value ? name : l))]
    column.options = [...new Set((column.options ?? []).map((o) => o === value ? name : o))]
    edit(all.map((row) => ({ row, column: column.index, value: name }))); remembered(); drawCards()
  })), item('check', '全选', () => { list.forEach((r) => checked.add(r)); marks() }), !all.length && item('trash', '移除空分组', () => { view.lanes = view.lanes.filter((l) => l !== value); applyView() }, { data: { bad: true } })], { width: 170 })
}
function laneMenu(anchor) {
  finish(true)
  const now = laneColumn()
  pop(anchor, laneFields(columns, rows).map((c) => { const b = item(c.type, '', () => { view.lane = keyOf(c); view.lanes = []; pageCounts.clear(); applyView() }); b.append(el('span', { textContent: c.label })); if (c === now) b.append(chosen(true)); return b }), { width: 200, keep: true })
}
function cardMenu(anchor) {
  finish(true)
  const again = (change) => keepOpen(() => { change(); applyView() }, anchor, cardMenu), pictures = columns.filter((c) => c.type === 'attachment')
  const choice = (label, options, value, set) => [el('h4', { textContent: t(label) }), el('div', { className: 'kinds' }, ...options.map(([k, text]) => el('button', { type: 'button', textContent: text, data: { on: k === value }, onclick: () => again(() => set(k)) })))]
  pop(anchor, [...(view.kind === 'gallery' ? choice('大小', [['small', t('小')], ['medium', t('中')], ['large', t('大')]], view.size, (k) => { view.size = k }) : []),
    ...choice('封面', [['auto', t('自动')], ['none', t('不显示')], ...pictures.map((c) => [keyOf(c), c.label])], view.cover ?? 'auto', (k) => { view.cover = k }),
    ...(view.cover === 'none' ? [] : choice('显示', [['', t('裁切填满')], ['whole', t('完整显示')]], view.whole ? 'whole' : '', (k) => { view.whole = !!k }))], { width: 280, keep: true })
}

// ---------------------------------------------------------------- calendar
function dateMenu(anchor) {
  finish(true)
  const now = dateColumn(), list = columns.filter((c) => c.type === 'date')
  pop(anchor, list.length ? list.map((c) => { const b = item('date', '', () => { view.date = keyOf(c); delete months[view.id]; applyView() }); b.append(el('span', { textContent: c.label })); if (c === now) b.append(chosen(true)); return b }) : [el('p', { textContent: t('没有可用的日期字段') })], { width: 200, keep: true })
}
function calendar(box) {
  const column = dateColumn()
  if (!column) return el('div', { className: 'ask' }, icon('calendar'), el('strong', { textContent: t('日历需要一个日期字段。') }), el('span', { textContent: t('没有可用的日期字段') }))
  const byDay = new Map(), loose = []
  for (const r of order) { const day = dayOf(rows[r][column.index]); if (!day) loose.push(r); else (byDay.get(day) ?? byDay.set(day, []).get(day)).push(r) }
  const now = today(), known = [...byDay.keys()].sort()
  // Start where there is something to see: this month, otherwise the nearest one with records.
  const month = months[view.id] ??= (known.some((d) => d.startsWith(now.slice(0, 7))) ? now : known.find((d) => d > now) ?? known.at(-1) ?? now).slice(0, 7)
  const days = monthDays(month), [y, m] = month.split('-').map(Number), turn = (n) => { const d = new Date(y, m - 1 + n, 1); months[view.id] = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); drawCards() }
  const room = Math.max(1, Math.floor((Math.max(104, (box.clientHeight - 76) / (days.length / 7)) - 34) / 27)), hue = columns.find((c) => c.type === 'singleSelect'), free = !locked()
  const event = (row) => {
    const [shot, name] = nameOf(row), picture = pictureOf(row)
    const node = el('button', { type: 'button', className: 'event', title: [shot, name].filter(Boolean).join(' '), data: { row, checked: checked.has(row) }, style: hue && rows[row][hue.index].trim() ? { '--hue': hueOf(rows[row][hue.index]) } : {}, onclick: (e) => { if (!carried) closePop?.(); opened(e, row) }, oncontextmenu: (e) => { e.preventDefault(); cellMenu(e, order.indexOf(row), true) }, onpointerdown: (e) => free && moveEvent(e, row, column) },
      picture ? pictureNode(picture, 160) : el('i'), el('span', { textContent: [shot, name].filter(Boolean).join(' ') }))
    return node
  }
  const names = english ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  return el('div', { className: 'calendar' }, el('header', {}, el('strong', { textContent: english ? new Date(y, m - 1, 1).toLocaleDateString('en', { month: 'long', year: 'numeric' }) : `${y}年${m}月` }), iconOnly('left', '上个月', () => turn(-1)), iconOnly('right', '下个月', () => turn(1)), button('', '今天', () => { months[view.id] = now.slice(0, 7); drawCards() }), el('b'),
    loose.length > 0 && el('button', { type: 'button', textContent: `${loose.length} ${t('条记录')}${english ? ' ' : ''}${t('没有日期')}`, onclick: (e) => pop(e.currentTarget, loose.slice(0, 100).map(event), { width: 260 }) })),
  el('div', { className: 'week' }, ...names.map((n) => el('span', { textContent: n }))),
  el('div', { className: 'days' }, ...days.map((day) => {
    const list = byDay.get(day) ?? [], fits = list.length > room ? Math.max(1, room - 1) : room
    return el('div', { className: 'day', data: { day, out: !day.startsWith(month), today: day === now } }, el('time', { dateTime: day, textContent: +day.slice(8) }), free && iconOnly('plus', '添加记录', () => newRecord({ [column.index]: writeDay(day, '', rows.map((r) => r[column.index]).find(dateParts)) }), { className: 'put' }),
      ...list.slice(0, fits).map(event), list.length > fits && el('button', { type: 'button', className: 'rest', textContent: `+${list.length - fits}`, onclick: (e) => pop(e.currentTarget, [el('h4', { textContent: day }), ...list.map(event)], { width: 260 }) }))
  })))
}
function moveEvent(e, row, column) {
  const node = e.currentTarget, many = checked.has(row) ? picked() : [row]
  carry(e, {
    begin: () => { const ghost = node.cloneNode(true); ghost.classList.add('carried'); ghost.style.width = node.offsetWidth + 'px'; node.dataset.moving = ''; if (many.length > 1) ghost.append(el('span', { className: 'n', textContent: many.length })); return { ghost } },
    over: (m, last) => { const day = document.elementFromPoint(m.clientX, m.clientY)?.closest('.day'); if (day !== last) { last?.removeAttribute('data-over'); day?.setAttribute('data-over', '') } return day },
    scroll: () => [$('cards')],
    drop: (day) => { const sample = rows.map((r) => r[column.index]).find(dateParts); if (day) edit(many.map((r) => ({ row: r, column: column.index, value: writeDay(day.dataset.day, rows[r][column.index], sample) }))); drawCards() },
  })
}
