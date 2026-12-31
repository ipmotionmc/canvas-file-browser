// A page from another computer over plain HTTP is not a secure context, where browsers leave these two out.
if (!crypto.randomUUID) crypto.randomUUID = () => {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128
  return Array.from(b, (x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join('') as `${string}-${string}-${string}-${string}-${string}`
}
export async function copyText(text: string) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text)
  const field = Object.assign(document.createElement('textarea'), { value: text, readOnly: true })
  field.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px'
  // Inside an open dialog everything outside it cannot take the selection.
  const place = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body
  place.append(field); field.select(); field.setSelectionRange(0, text.length)
  const done = document.execCommand('copy')
  field.remove()
  if (!done) throw Error('复制失败')
}
