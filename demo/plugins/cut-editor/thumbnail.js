// The clapperboard works for offline media, large timelines and damaged markers.
function clapperboard(durations) {
  const canvas = new OffscreenCanvas(256, 160)
  const ctx = canvas.getContext('2d')
  ctx.translate(48, 0)
  function box(x, y, w, h, radius, fill) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, radius)
    ctx.fill()
  }
  const shell = ctx.createLinearGradient(0, 53, 0, 151)
  shell.addColorStop(0, '#158c87')
  shell.addColorStop(1, '#0a4246')
  ctx.shadowColor = '#00192350'
  ctx.shadowBlur = 6
  ctx.shadowOffsetY = 3
  box(10, 53, 140, 95, 17, shell)
  ctx.shadowColor = 'transparent'
  function slate(y, slope) {
    ctx.save()
    box(10, y, 140, 18, 5, '#142830')
    ctx.clip()
    ctx.fillStyle = '#edf8f7'
    for (let x = 19; x <= 137; x += 34) {
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + 16, y)
      ctx.lineTo(x + 16 + slope, y + 18)
      ctx.lineTo(x + slope, y + 18)
      ctx.fill()
    }
    ctx.restore()
  }
  ctx.save()
  ctx.translate(10, 50)
  ctx.rotate(-.205)
  ctx.translate(-10, -50)
  slate(32, 12)
  ctx.restore()
  slate(52, -12)
  ctx.fillStyle = '#f4fffc'
  ctx.beginPath()
  ctx.moveTo(68, 85)
  ctx.quadraticCurveTo(68, 79, 74, 82)
  ctx.lineTo(99, 96)
  ctx.quadraticCurveTo(104, 99, 99, 102)
  ctx.lineTo(74, 116)
  ctx.quadraticCurveTo(68, 119, 68, 113)
  ctx.fill()
  const spans = durations.length ? durations.slice(0, 8) : [1, 2, 1]
  const total = spans.reduce((sum, value) => sum + value, 0) || 1
  let x = 25
  for (const [index, span] of spans.entries()) {
    const width = span / total * 110
    box(x, 127, Math.max(1, width - 2), 7, 2, index % 2 ? '#70d4c8' : '#f9c067')
    x += width
  }
  return ctx.getImageData(0, 0, 256, 160).data
}

window.run = ({ text, truncated }) => {
  const z = window.bohuZod
  try {
    if (truncated) return { pixels: clapperboard([]), lines: ['Large timeline'] }
    const project = z.object({
      title: z.string().optional(),
      clips: z.array(z.object({ in: z.number().nonnegative(), out: z.number().positive().max(86400) })).max(1000),
    }).parse(JSON.parse(text))
    const durations = project.clips.map(clip => Math.max(0, clip.out - clip.in))
    const total = durations.reduce((sum, value) => sum + value, 0)
    return {
      title: (project.title || 'Untitled').slice(0, 100),
      lines: [durations.length + ' clips   ·   ' + total.toFixed(2) + ' s'],
      bars: durations.slice(0, 64),
      pixels: clapperboard(durations),
    }
  } catch {
    return { pixels: clapperboard([]), lines: ['Check timeline.json'] }
  }
}
