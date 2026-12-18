// Runs in the isolated preload. Never accept selectors, scripts or event handlers from a model.
export function inspectWebPage() {
  const visible = (element: HTMLElement) => {
    if (element.closest('[hidden],[aria-hidden="true"],[contenteditable],form,textarea,select,script,style,noscript')) return false
    const rect = element.getBoundingClientRect()
    return rect.height > 0 && rect.width > 0 && rect.bottom > 0 && rect.top < innerHeight &&
      rect.right > 0 && rect.left < innerWidth && element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const lines: string[] = []
  let length = 0
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let i = 0; i < 12000 && length < 6000 && walker.nextNode(); i++) {
    const node = walker.currentNode
    const text = node.textContent?.trim()
    if (!text || !node.parentElement || !visible(node.parentElement)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (box.bottom <= 0 || box.top >= innerHeight || !box.width) continue
    const line = text.slice(0, 1500)
    lines.push(line)
    length += line.length + 1
  }
  const links: { label: string; href: string }[] = []
  const seen = new Set<string>()
  for (let i = 0; i < Math.min(document.links.length, 3000) && links.length < 30; i++) {
    const link = document.links[i]
    if (!(link instanceof HTMLAnchorElement) || !visible(link) || seen.has(link.href) ||
        !/^https?:/i.test(link.href) || link.href.length > 4096 || link.username || link.password) continue
    const label = (link.innerText || link.ariaLabel || link.title || link.querySelector('img')?.alt || '').trim()
    if (!label) continue
    seen.add(link.href)
    links.push({ label: label.slice(0, 120), href: link.href })
  }
  return {
    title: document.title.trim().slice(0, 240),
    text: lines.join('\n').slice(0, 6000),
    hasVideo: Array.from(document.querySelectorAll('video')).some(visible),
    links,
    canScrollDown: scrollY + innerHeight < document.documentElement.scrollHeight - 2,
  }
}
