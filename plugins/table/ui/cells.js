const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue
    if (key === 'data') for (const [name, v] of Object.entries(value)) { if (v !== undefined && v !== false) node.dataset[name] = v === true ? '' : v }
    else if (key === 'style') for (const [name, v] of Object.entries(value)) node.style.setProperty(name, v)
    else if (key in node && !key.startsWith('aria-')) node[key] = value
    else node.setAttribute(key, value)
  }
  const list = children.filter((c) => c !== null && c !== undefined && c !== false)
  if (list.length) node.append(...list)
  return node
}
function put(node, children) { node.replaceChildren(...children.flat().filter((c) => c !== null && c !== undefined && c !== false)); return node }
const shapes = {
  back: 'M8 8L4 12l4 4M4 12h7M16 8l4 4-4 4M20 12h-7',
  go: 'M14 5h5v5M19 5l-9 9M17 14v5H5V7h5',
  link: 'M8 7H5v10h3M16 7h3v10h-3M8 12h8', formula: 'M16 5h-2.5a2 2 0 0 0-2 1.7L9.5 17.3a2 2 0 0 1-2 1.7H6M8 11h7M14.5 14l4.5 5M19 14l-4.5 5',
  grid: 'M4 5h16v14H4zM4 10h16M10 5v14', board: 'M4 5h4.5v14H4zM10 5h4.5v9H10zM16 5h4v12h-4z', gallery: 'M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z', calendar: 'M4 6h16v14H4zM4 11h16M8 3v5M16 3v5M8 15h.01M12 15h.01M16 15h.01', left: 'M14 7l-5 5 5 5', lane: 'M4 5h4.5v14H4zM10 5h4.5v9H10zM16 5h4v12h-4z', card: 'M4 5h16v14H4zM4 13h16M7 16h6',
  plus: 'M12 5v14M5 12h14', fields: 'M4 6h16M4 12h16M4 18h10', filter: 'M3 5h18l-7 8v6l-4 2v-8z', sort: 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4', height: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  undo: 'M9 14l-5-5 5-5M4 9h10a6 6 0 0 1 0 12h-3', redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3', chat: 'M4 5h16v11H9l-5 4z', more: 'M5 12h.01M12 12h.01M19 12h.01', down: 'M7 10l5 5 5-5', close: 'M6 6l12 12M18 6L6 18', open: 'M9 4H4v5M15 20h5v-5M4 4l6 6M20 20l-6-6',
  up: 'M7 14l5-5 5 5', right: 'M10 7l5 5-5 5', dots: 'M12 5v.01M12 12v.01M12 19v.01', sortBoth: 'M8 5v14M4.500 8.500L8 5l3.500 3.500M16 19V5M12.500 15.500L16 19l3.500-3.500', sortUp: 'M12 19V5M6 11l6-6 6 6', sortDown: 'M12 5v14M6 13l6 6 6-6', group: 'M4 5h16M8 10h12M8 14h12M4 19h16', pin: 'M9 4v16M4 4h16v16H4z', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01', film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 10h4M4 14h4M16 10h4M16 14h4', sound: 'M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4', file: 'M6 3h8l4 4v14H6zM14 3v4h4', table: 'M4 5h16v14H4zM4 10h16M10 5v14', check: 'M5 12l5 5 9-10', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  text: 'M5 7V5h14v2M12 5v14M9 19h6', number: 'M9 4L7 20M17 4l-2 16M4 9h16M3 15h16', percent: 'M19 5L5 19M7 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', date: 'M4 6h16v14H4zM4 11h16M8 3v5M16 3v5', checkbox: 'M4 4h16v16H4zM8 12l3 3 5-6', singleSelect: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM9 11l3 3 3-3', multiSelect: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01', url: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1', attachment: 'M20 11l-8 8a5 5 0 0 1-7-7l8-8a3.5 3.5 0 0 1 5 5l-8 8a2 2 0 0 1-3-3l7-7',
}
const icon = (name) => { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', shapes[name]); if (name === 'dots' || name === 'more') svg.style.strokeWidth = 3; svg.append(path); return svg }

const hues = ['#3b82c4', '#2f9d78', '#c9892b', '#8a63c9', '#cf5f7c', '#2b9aa8', '#7f9334', '#b8683a', '#5b6fd0', '#a3559f']
const hueOf = (text) => { let n = 0; for (const c of text) n = (n * 31 + c.codePointAt(0)) >>> 0; return hues[n % hues.length] }
const tag = (text) => el('span', { className: 'tag', textContent: text, title: text, style: { '--hue': hueOf(text) } })

/** References are written relative to the table. The page API wants them relative to the project. */
let home = ''
/** @param from the folder of the table the reference stands in */
function toProject(reference, from = home) {
  if (/^(?:[a-z][\w+.-]*:|[/\\])/i.test(reference)) return null
  const parts = from ? from.split('/') : []
  for (const part of reference.replace(/\\/g, '/').split('/')) {
    if (part === '..') { if (!parts.length) return null; parts.pop() } else if (part && part !== '.') parts.push(part)
  }
  return parts.length ? 'project:' + parts.join('/') : null
}
function fromProject(path, from = home) {
  const a = from ? from.split('/') : [], b = path.replace(/^project:/, '').split('/')
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return '../'.repeat(a.length - i) + b.slice(i).join('/')
}
const isClip = (path) => /\.(mp4|mov|m4v|webm)$/i.test(path), isSound = (path) => /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(path)
const joined = (items) => items.some((v) => v.includes('|') || v.startsWith('[')) ? JSON.stringify(items) : items.join('|')

function attachment(reference, size, onclick, from) {
  const path = toProject(reference, from), name = reference.split(/[/\\]/).at(-1)
  const plain = (lost) => { node.replaceChildren(icon(isSound(name) ? 'sound' : isClip(name) ? 'film' : 'file'), el('span', { textContent: name })); delete node.dataset.clip; node.dataset.file = ''; if (lost) node.dataset.lost = '' }
  const node = el('button', { className: 'shot', type: 'button', tabIndex: -1, title: reference, 'aria-label': name, data: { clip: isClip(name) }, onclick: path && onclick ? (e) => onclick(e, path, name) : null })
  // Files in hidden folders are kept from every plugin. They are not missing.
  const hidden = path?.slice(8).split('/').some((part) => part.startsWith('.'))
  if (hidden) node.title = reference + ' · ' + t('在隐藏文件夹中，无法预览'), node.onclick = null
  if (!path || hidden || isSound(name)) plain(!path)
  else node.append(el('img', { src: bohu.thumb(path, size), alt: '', loading: 'lazy', draggable: false, onerror: () => plain(!isClip(name)) }))
  return node
}
/** What a cell shows. Editing never depends on this. */
function content(value, column, { size = 160, find = '', onfile, from, quiet, compact, problem } = {}) {
  if (problem) return el('p', { className: 'wrong', textContent: value, title: problem })
  if (column.type === 'checkbox') return value.trim() || column.always ? el('div', { className: 'tick', data: { on: Csv.isChecked(value) } }, icon('check')) : null
  if (!value) return null
  if (column.type === 'singleSelect') return el('div', { className: 'tags' }, tag(value))
  if (column.type === 'multiSelect') return el('div', { className: 'tags', data: { many: true } }, ...Csv.csvValues(value).map(tag))
  if (column.type === 'attachment') return el('div', { className: 'files' }, ...Csv.csvValues(value).map((r) => attachment(r, size, onfile, from)))
  if (column.type === 'link') return el('div', { className: 'tags' }, ...linksIn(value, column, from).map((l) => chip(l, { quiet, compact })))
  if (column.type === 'percent' && /^[+-]?\d+(\.\d+)?%$/.test(value.trim())) return el('div', { className: 'meter', textContent: value.trim(), style: { '--part': Math.min(100, Math.max(0, parseFloat(value))) + '%' } })
  if (column.type === 'date') value = localTime(value)
  // A result like 16.666667 is easier to read rounded. Sorting and other formulas keep all of it.
  const exact = value
  if (column.formula && column.type === 'number' && value.trim()) value = String(+Number(value).toFixed(2))
  if (column.type === 'url') return el('p', { className: 'url', textContent: value.trim().replace(/^https?:\/\/(www\.)?/i, ''), title: value.trim() })
  const node = el('p'), at = find ? value.toLowerCase().indexOf(find) : -1
  if (exact !== value) node.title = exact
  if (at < 0) node.textContent = value
  else node.append(value.slice(0, at), el('mark', { textContent: value.slice(at, at + find.length) }), value.slice(at + find.length))
  return node
}

let closePop = null
/** One popover at a time, placed beside its anchor and kept inside the window. */
function pop(anchor, children, { width, onclose, keep } = {}) {
  closePop?.()
  const box = anchor instanceof Element ? anchor.getBoundingClientRect() : anchor
  const node = el('div', { className: 'pop', role: 'dialog' }, ...children)
  if (width) node.style.width = width + 'px'
  document.body.append(node)
  const place = () => {
    const { offsetWidth: w, offsetHeight: h } = node, below = innerHeight - box.bottom - 8, up = below < h && box.top > below
    node.style.left = Math.max(8, Math.min(box.left, innerWidth - w - 8)) + 'px'
    node.style.top = (up ? Math.max(8, box.top - h - 4) : Math.min(box.bottom + 4, innerHeight - h - 8)) + 'px'
  }
  place()
  const outside = (e) => { if (!node.contains(e.target)) close() }
  const close = () => { if (closePop !== close) return; closePop = null; removeEventListener('pointerdown', outside, true); node.remove(); onclose?.() }
  closePop = close
  setTimeout(() => addEventListener('pointerdown', outside, true))
  node.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } })
  if (!keep) node.querySelector('input:not([type=checkbox]),button')?.focus()
  return { node, close, place }
}
function lightbox(path, name) {
  const url = bohu.url(path), close = () => { node.remove(); removeEventListener('keydown', key, true) }
  const node = el('div', { className: 'view', role: 'dialog', 'aria-label': name, onclick: (e) => { if (e.target === node) close() } },
    isClip(name) ? el('video', { src: url, controls: true, autoplay: true, playsInline: true }) : isSound(name) ? el('audio', { src: url, controls: true, autoplay: true }) : el('img', { src: url, alt: name, onclick: close }), el('span', { textContent: name }))
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }
  addEventListener('keydown', key, true)
  document.body.append(node)
}
