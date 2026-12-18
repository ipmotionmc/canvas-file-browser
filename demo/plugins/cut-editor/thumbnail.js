// Render actual durations in the host without creating a video decoder.
window.run = ({ text, truncated }) => {
  if (truncated) return { lines: ['Large timeline'] }
  const project = JSON.parse(text)
  if (!Array.isArray(project?.clips)) throw Error('Expected a timeline')
  const durations = project.clips.map(clip => Math.max(0, Number(clip.out) - Number(clip.in)))
  const total = durations.reduce((sum, value) => sum + value, 0)
  return {
    title: String(project.title || 'Untitled').slice(0, 100),
    lines: [durations.length + ' clips   ·   ' + total.toFixed(2) + ' s'],
    bars: durations.slice(0, 64),
  }
}
