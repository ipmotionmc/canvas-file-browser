// Runs in the isolated preload, where the page can neither read nor change it.
// The host asks for one of these fixed operations by name.

const refs = new Map<number, WeakRef<Element>>()
const numbers = new WeakMap<Element, number>()
let next = 1
function numberOf(element: Element) {
  let n = numbers.get(element)
  if (!n) {
    numbers.set(element, (n = next++))
    refs.set(n, new WeakRef(element))
  }
  return n
}
function elementOf(ref: number) {
  const element = refs.get(ref)?.deref()
  if (!element?.isConnected) throw Error('元素 ' + ref + ' 已不在页面上，请重新读取')
  return element
}

const CURSOR = 'bohu-pointer'
const clean = (text: string | null | undefined, max = 100) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const isInput = (element: Element): element is HTMLInputElement => element.localName === 'input'

/** Where a frame's own origin sits in the top viewport. Zero outside frames. */
function frameOffset(element: Element) {
  let x = 0, y = 0
  for (let view = element.ownerDocument.defaultView; view && view !== window; view = view.parent as Window & typeof globalThis) {
    const frame = view.frameElement
    if (!frame) break
    const box = frame.getBoundingClientRect()
    x += box.left + frame.clientLeft
    y += box.top + frame.clientTop
  }
  return { x, y }
}
function boxOf(element: Element) {
  const { x, y } = frameOffset(element)
  const box = element.getBoundingClientRect()
  return { left: box.left + x, top: box.top + y, right: box.right + x, bottom: box.bottom + y, width: box.width, height: box.height }
}
type Box = ReturnType<typeof boxOf>
const onScreen = (box: Box) => box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth
const shown = (element: Element) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true })

const ROLES = new Set(['button', 'link', 'tab', 'checkbox', 'radio', 'switch', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem'])
function roleOf(element: Element): string | undefined {
  const role = element.getAttribute('role')?.split(' ')[0]
  if (role && ROLES.has(role)) return role
  const tag = element.localName
  if (tag === 'a') return element.hasAttribute('href') ? 'link' : undefined
  if (isInput(element)) return element.type === 'hidden' ? undefined : ['button', 'submit', 'reset', 'image'].includes(element.type) ? 'button' : element.type + ' input'
  if (tag === 'button' || tag === 'select' || tag === 'textarea' || tag === 'video' || tag === 'audio') return tag
  if (tag === 'summary') return 'button'
  if (tag === 'iframe') return 'frame'
  const editable = element.getAttribute('contenteditable')
  if (editable !== null && editable !== 'false') return 'editor'
}
/** A picture without a description is still known by its file. */
function fileName(element: Element | null) {
  const source = (element as HTMLImageElement | null)?.currentSrc ?? ''
  if (!/^https?:/.test(source)) return ''
  try { return clean(decodeURIComponent(new URL(source).pathname.split('/').pop() ?? '')) } catch { return '' }
}
function nameOf(element: Element) {
  const labelled = element.getAttribute('aria-labelledby')?.split(/\s+/)
    .map(id => element.ownerDocument.getElementById(id)?.textContent).join(' ')
  const field = element as HTMLInputElement
  const button = isInput(element) && ['button', 'submit', 'reset'].includes(element.type)
  return clean(element.getAttribute('aria-label')) || clean(labelled) || clean(field.labels?.[0]?.textContent) ||
    (button ? clean(element.value) : '') || clean(element.getAttribute('placeholder')) ||
    (['input', 'select', 'textarea'].includes(element.localName) ? '' : clean((element as HTMLElement).innerText)) ||
    clean(element.getAttribute('title')) || clean(element.getAttribute('alt')) ||
    clean(element.querySelector('img[alt]')?.getAttribute('alt')) || clean(element.querySelector('svg title')?.textContent) ||
    clean(element.getAttribute('name')) || fileName(element.localName === 'img' ? element : element.querySelector('img'))
}
function stateOf(element: Element) {
  const notes: string[] = []
  const field = element as HTMLInputElement
  if (isInput(element) && element.type === 'password') notes.push(element.value ? 'filled' : 'empty')
  else if (element.localName === 'select') {
    const { options, selectedIndex } = element as HTMLSelectElement
    notes.push('selected ' + JSON.stringify(clean(options[selectedIndex]?.label)))
    notes.push('options ' + JSON.stringify(Array.from(options).slice(0, 15).map(o => clean(o.label, 40))))
  } else if (isInput(element) && ['checkbox', 'radio'].includes(element.type)) notes.push(element.checked ? 'checked' : 'unchecked')
  else if (['input', 'textarea'].includes(element.localName) && !['button', 'submit', 'reset', 'image', 'file'].includes(field.type) && field.value)
    notes.push('value ' + JSON.stringify(clean(field.value, 80)))
  if (field.disabled || element.getAttribute('aria-disabled') === 'true') notes.push('disabled')
  for (const name of ['checked', 'expanded', 'selected', 'pressed']) {
    const value = element.getAttribute('aria-' + name)
    if (value === 'true' || (value === 'false' && name !== 'selected')) notes.push((value === 'true' ? '' : 'not ') + name)
  }
  if (element.localName === 'a') {
    const link = element as HTMLAnchorElement
    notes.push('→ ' + (link.origin === location.origin ? link.pathname + link.search : link.host || link.protocol).slice(0, 90))
  }
  return notes.join(' ')
}

/** Every element, through open shadow roots and frames of the same site. */
function* elements(root: Document | ShadowRoot): Generator<Element> {
  for (const element of root.querySelectorAll('*')) {
    if (element.localName === CURSOR) continue
    yield element
    if (element.shadowRoot) yield* elements(element.shadowRoot)
    if (element.localName === 'iframe') {
      let inner: Document | null = null
      try { inner = (element as HTMLIFrameElement).contentDocument } catch { /* Another site. */ }
      if (inner?.body) yield* elements(inner)
    }
  }
}

const SILENT = 'script,style,noscript,template,textarea,select,option,title'
const LIMITS = { view: { text: 6000, lines: 130 }, full: { text: 30000, lines: 500 } }

export function observePage(options: { full?: boolean; text?: number } = {}) {
  const limit = { ...(options.full ? LIMITS.full : LIMITS.view), ...(options.text && { text: options.text }) }
  const inside = (box: Box) => box.width > 0 && box.height > 0 && (options.full || onScreen(box))
  const lines: string[] = [], text: string[] = []
  let length = 0, more = false, hasVideo = false, visited = 0
  let block: Element | null = null
  for (const element of elements(document)) {
    if (++visited > 30000) { more = true; break }
    let role = roleOf(element)
    const file = isInput(element) && element.type === 'file'
    const visible = shown(element) && inside(boxOf(element))
    if (visible && element.localName === 'video') hasVideo = true
    if (!role && visible && element.localName === 'img' && (element as HTMLImageElement).width >= 120 && (element as HTMLImageElement).height >= 90) role = 'image'
    if (!role && visible && !element.closest('a,button,label') && getComputedStyle(element).cursor === 'pointer' &&
        element.parentElement && getComputedStyle(element.parentElement).cursor !== 'pointer') role = 'clickable'
    // Sites hide the real file field behind their own button.
    if (role && (visible || file)) {
      if (lines.length < limit.lines)
        lines.push('[' + numberOf(element) + '] ' + [role, JSON.stringify(nameOf(element)), stateOf(element), !visible && 'hidden'].filter(Boolean).join(' '))
      else more = true
    }
    if (!visible || length >= limit.text || element.closest(SILENT)) continue
    for (const node of element.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue
      const line = clean(node.textContent, 1500)
      if (!line) continue
      if (!options.full) {
        const range = element.ownerDocument.createRange()
        range.selectNodeContents(node)
        const box = range.getBoundingClientRect(), offset = frameOffset(element)
        if (!box.width || box.bottom + offset.y <= 0 || box.top + offset.y >= innerHeight) continue
      }
      let owner: Element | null = element
      while (owner && getComputedStyle(owner).display.startsWith('inline')) owner = owner.parentElement
      if (owner === block && text.length) text[text.length - 1] += ' ' + line
      else text.push(line)
      block = owner
      length += line.length + 1
      if (length >= limit.text) { more = true; break }
    }
  }
  return {
    title: clean(document.title, 240), text: text.join('\n').slice(0, limit.text), elements: lines, more, hasVideo,
    canScrollDown: scrollY + innerHeight < document.documentElement.scrollHeight - 2, canScrollUp: scrollY > 2,
    size: { width: innerWidth, height: innerHeight },
  }
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
function hit(x: number, y: number) {
  let found = document.elementFromPoint(x, y)
  for (let depth = 0; found && depth < 12; depth++) {
    let inner: Element | null | undefined
    if (found.shadowRoot) inner = found.shadowRoot.elementFromPoint(x, y)
    else if (found.localName === 'iframe') {
      try {
        const box = boxOf(found)
        inner = (found as HTMLIFrameElement).contentDocument?.elementFromPoint(x - box.left - found.clientLeft, y - box.top - found.clientTop)
      } catch { /* Another site. */ }
    }
    if (!inner || inner === found) break
    found = inner
  }
  return found
}
function holds(outer: Element, inner: Element | null) {
  for (let node: Node | null = inner; node; node = node instanceof ShadowRoot ? node.host : node.parentNode)
    if (node === outer) return true
  return false
}

/** Bring an element into view and find a point of it that nothing covers. */
export async function locate(ref: number): Promise<{ x: number; y: number; name: string; tag: string; type: string; href?: string; source?: string; covered?: string }> {
  const element = elementOf(ref)
  let box = boxOf(element)
  if (box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) {
    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    await pause(120)
    box = boxOf(element)
  }
  const about = {
    name: nameOf(element) || element.localName, tag: element.localName, type: isInput(element) ? element.type : '',
    href: element.localName === 'a' ? (element as HTMLAnchorElement).href : undefined,
    source: ['img', 'video', 'audio'].includes(element.localName) ? (element as HTMLImageElement).currentSrc || (element as HTMLImageElement).src : undefined,
  }
  if (about.type === 'file' && !onScreen(box)) return { ...about, x: 0, y: 0 }
  if (!onScreen(box) || !shown(element)) throw Error('元素 ' + ref + ' 当前不可见')
  const left = Math.max(0, box.left), right = Math.min(innerWidth, box.right), top = Math.max(0, box.top), bottom = Math.min(innerHeight, box.bottom)
  let cover: Element | null = null
  for (const [fx, fy] of [[.5, .5], [.2, .5], [.8, .5], [.5, .2], [.5, .8], [.1, .1]]) {
    const x = left + (right - left) * fx, y = top + (bottom - top) * fy
    const found = hit(x, y)
    // A click on what wraps the element, such as a picture's link, is a click on the element.
    if (holds(element, found) || (found?.closest('a,button,label,[role=button],[role=link]') && holds(found, element))) return { ...about, x, y }
    cover ??= found
  }
  const { width, height } = box
  return { ...about, x: left + Math.min(width, right - left) / 2, y: top + Math.min(height, bottom - top) / 2,
    covered: cover ? cover.localName + ' ' + JSON.stringify(nameOf(cover).slice(0, 40)) : '其他内容' }
}

function changed(element: Element) {
  element.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
}
/** Focus a field and choose what typing replaces. Returns true when the value had to be set directly. */
export function prepareField(ref: number, text: string, append: boolean) {
  const element = elementOf(ref) as HTMLInputElement
  if (element.disabled || element.readOnly) throw Error('该输入框不可编辑')
  if (isInput(element) && ['date', 'time', 'month', 'week', 'datetime-local', 'color', 'range'].includes(element.type)) {
    // These fields take a formatted value, not keystrokes.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, text)
    if (element.value !== text && element.type !== 'range') throw Error('格式不正确，' + element.type + ' 输入框当前为 ' + JSON.stringify(element.value))
    changed(element)
    return true
  }
  const editor = element.closest<HTMLElement>('[contenteditable]:not([contenteditable=false])')
  if (!editor && !('select' in element)) throw Error('该元素不是输入框')
  element.focus()
  if (editor) {
    const selection = element.ownerDocument.getSelection()!
    selection.selectAllChildren(editor)
    if (append) selection.collapseToEnd()
  } else if (append) {
    try { element.setSelectionRange(element.value.length, element.value.length) } catch { /* Number and email fields have no caret API. */ }
  } else element.select()
  return false
}
export function chooseOptions(ref: number, values: string[]) {
  const select = elementOf(ref) as HTMLSelectElement
  if (select.localName !== 'select') throw Error('该元素不是下拉框，请点击后再选择')
  const wanted = values.map(value => {
    const options = Array.from(select.options)
    const option = options.find(o => o.value === value || clean(o.label) === clean(value)) ?? options.find(o => clean(o.label).includes(clean(value)))
    if (!option) throw Error('没有选项 ' + JSON.stringify(value))
    return option
  })
  for (const option of select.options) option.selected = wanted.includes(option)
  changed(select)
}
export async function scrollPage(options: { ref?: number; dx: number; dy: number }) {
  let target: Element | null = options.ref ? elementOf(options.ref) : null
  while (target && !(target.scrollHeight > target.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(target).overflowY))) target = target.parentElement
  const { dx, dy } = options
  if (target) target.scrollBy({ left: dx * target.clientWidth * .8, top: dy * target.clientHeight * .8, behavior: 'instant' })
  else {
    const before = scrollY
    window.scrollBy({ left: dx * innerWidth * .8, top: dy * innerHeight * .8, behavior: 'instant' })
    // Many apps scroll a pane instead of the document.
    if (dy && scrollY === before) {
      let pane = document.elementFromPoint(innerWidth / 2, innerHeight / 2)
      while (pane && !(pane.scrollHeight > pane.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(pane).overflowY))) pane = pane.parentElement
      pane?.scrollBy({ top: dy * pane.clientHeight * .8, behavior: 'instant' })
    }
  }
  await pause(350)
}
export async function waitForText(text: string, ms: number) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (document.body?.innerText.includes(text)) return true
    await pause(200)
  }
  return false
}
/** Mark a file field for a moment so the host can find it, then remove the mark. */
export function markFile(ref: number, token: string | null) {
  const element = elementOf(ref)
  if (token) element.setAttribute('data-agent-file', token)
  else element.removeAttribute('data-agent-file')
}
/** Pictures a page made itself have no address to download, so save them as the page would. */
export function saveLocal(source: string, name: string) {
  const link = document.createElement('a')
  link.href = source
  link.download = name
  link.click()
}

// ---- The agent's pointer. Drawn in a closed root and never in the way of the page.
let pointer: { host: HTMLElement; body: HTMLElement; ring: HTMLElement; path: SVGElement; tag: HTMLElement; timer?: ReturnType<typeof setTimeout>; x: number; y: number } | undefined
function pointerElement() {
  if (pointer?.host.isConnected) return pointer
  const host = document.createElement(CURSOR)
  host.setAttribute('aria-hidden', 'true')
  host.popover = 'manual'
  host.style.cssText = 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;margin:0;border:0;padding:0;background:none;overflow:hidden;pointer-events:none;z-index:2147483647'
  const root = host.attachShadow({ mode: 'closed' })
  const body = document.createElement('div')
  body.style.cssText = 'position:absolute;left:0;top:0;width:24px;height:24px;will-change:transform'
  const ring = document.createElement('div')
  ring.style.cssText = 'position:absolute;left:-15px;top:-15px;width:30px;height:30px;border-radius:50%;box-sizing:border-box;border:2px solid;opacity:0'
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.style.cssText = 'position:absolute;left:-3px;top:-2px;width:24px;height:24px;filter:drop-shadow(0 1px 2px #0006)'
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', 'M3.5 2.2 19 11.6l-7 1.7-3.6 6.5z')
  path.setAttribute('stroke', '#fff')
  path.setAttribute('stroke-width', '1.6')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  const tag = document.createElement('div')
  tag.style.cssText = 'position:absolute;left:15px;top:17px;padding:2px 7px;border-radius:9px;color:#fff;font:500 11px/15px system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 4px #0004'
  body.append(ring, svg, tag)
  root.append(body)
  document.documentElement.append(host)
  return pointer = { host, body, ring, path, tag, x: innerWidth / 2, y: innerHeight / 2 }
}
/** Glide to a point, so a person can see where the next click lands. */
export async function movePointer(x: number, y: number, animate: boolean, look: { name: string; color: string }) {
  const p = pointerElement()
  p.tag.textContent = look.name
  p.path.setAttribute('fill', look.color)
  p.tag.style.background = p.ring.style.borderColor = look.color
  p.ring.style.backgroundColor = look.color + '33'
  // Opening again puts it above any dialog the page has opened since.
  try { if (p.host.matches(':popover-open')) p.host.hidePopover(); p.host.showPopover() } catch { /* Still visible by z-index. */ }
  clearTimeout(p.timer)
  p.host.style.display = 'block'
  const from = { x: p.x, y: p.y }, to = `translate(${x}px,${y}px)`
  p.x = x
  p.y = y
  p.body.style.transform = to
  p.timer = setTimeout(hidePointer, 60000)
  if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const ms = Math.min(520, 160 + Math.hypot(x - from.x, y - from.y) * .5)
  p.body.animate([{ transform: `translate(${from.x}px,${from.y}px)` }, { transform: to }], { duration: ms, easing: 'cubic-bezier(.3,.1,.2,1)' })
  await pause(ms)
}
export function pressPointer() {
  pointer?.ring.animate([{ opacity: 1, transform: 'scale(.3)' }, { opacity: 0, transform: 'scale(1.4)' }], { duration: 420, easing: 'ease-out' })
}
export function hidePointer() {
  if (pointer) pointer.host.style.display = 'none'
}
export function showPointer() {
  if (pointer) pointer.host.style.display = 'block'
}

export const pageOperations = { observePage, locate, prepareField, chooseOptions, scrollPage, waitForText, markFile, saveLocal, movePointer, pressPointer, hidePointer, showPointer }
export type PageOperations = typeof pageOperations
