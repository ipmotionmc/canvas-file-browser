export type PaneSize = { min: number; max: number; width: number }

const minCanvas = 290
const minChat = 320
export const defaultChat = 425

export function clampPane({ min, max }: Pick<PaneSize, 'min' | 'max'>, width: number) {
  return Math.max(min, Math.min(max, Math.round(width)))
}

// The rail takes precedence. The conversation can use any remaining space
// above the canvas minimum. Neither window resizing nor folding changes prefs.
export function sessionLayout(viewport: number, split: boolean, english: boolean, width: number | null): PaneSize {
  const min = english ? 205 : 182
  const reserved = viewport <= 850 ? 48 : split ? minChat + minCanvas : 360
  const max = Math.max(min, Math.min(380, viewport - reserved))
  const auto = viewport <= 850 ? 218 : Math.min(english ? 250 : 238, Math.round(viewport * (english ? .17 : .1565)))
  return { min, max, width: clampPane({ min, max }, width ?? auto) }
}

export function chatLayout(viewport: number, rail: number, preferred: number): PaneSize {
  // In drawer mode the rail overlays the workbench.
  const available = viewport - (viewport <= 850 ? 0 : rail) - minCanvas
  const max = Math.max(minChat, Math.min(560, available))
  return { min: minChat, max, width: clampPane({ min: minChat, max }, preferred) }
}
