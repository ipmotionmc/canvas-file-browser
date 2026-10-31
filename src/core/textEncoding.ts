/** Shared decoding for file previews and local table reads. */
export function decodeText(buf: ArrayBuffer | Uint8Array): string | null {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  const head = bytes.subarray(0, 8192)
  for (let i = 0; i < head.length; i++) if (head[i] === 0) return null
  let text = new TextDecoder('utf-8').decode(bytes)
  const bad = (text.match(/\uFFFD/g) ?? []).length
  if (bad > 4 && bad > text.length / 2000) {
    try { text = new TextDecoder('gbk').decode(bytes) } catch { /* Keep UTF-8 fallback. */ }
  }
  return text.replace(/^\uFEFF/, '')
}
