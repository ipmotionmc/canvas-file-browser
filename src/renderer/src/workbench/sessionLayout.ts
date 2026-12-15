// Reserve enough space for both the conversation (up to 40vw) and the canvas.
export function sessionLayout(viewport: number, split: boolean, english: boolean, width: number | null) {
  const min = english ? 205 : 182
  const reserved = split ? Math.min(560, Math.ceil(viewport * .4)) + 290 : 360
  const max = Math.max(min, Math.min(380, viewport - reserved))
  const auto = Math.min(english ? 250 : 238, Math.round(viewport * (english ? .17 : .1565)))
  return { min, max, width: Math.max(min, Math.min(max, width ?? auto)) }
}
