// Blocks that cannot be understood are kept as they are, so saving never loses them.
const clock = /(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/
const seconds = (text) => { const m = clock.exec(text); return m ? m[1] * 3600 + m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000 : null }
const pad = (n, size = 2) => String(n).padStart(size, '0')
const stamp = (value) => { const ms = Math.max(0, Math.round(value * 1000)); return pad(Math.floor(ms / 3600000)) + ':' + pad(Math.floor(ms / 60000) % 60) + ':' + pad(Math.floor(ms / 1000) % 60) + ',' + pad(ms % 1000, 3) }
function parseSrt(text) {
  return text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/).filter((b) => b.trim()).map((block) => {
    const lines = block.replace(/^\n+/, '').split('\n'), at = lines.findIndex((l) => l.includes('-->'))
    if (at < 0 || at > 1) return { raw: block }
    const [from, to] = lines[at].split('-->'), start = seconds(from), end = seconds(to)
    return start === null || end === null ? { raw: block } : { start, end, text: lines.slice(at + 1).join('\n') }
  })
}
const formatSrt = (cues) => cues.map((c, i) => c.raw ?? `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}`).join('\n\n') + (cues.length ? '\n' : '')
