export interface Box { left: number; top: number; width: number; height: number }
export type Side = 'right' | 'left' | 'top' | 'bottom' | 'inside'
/** `BAR` leaves the canvas's own toolbar in sight. */
const GAP = 16, EDGE = 14, BAR = 84

/** Beside what the card explains, on the first side with room for it. What fills the window has the card inside, near its lower edge. */
export function placeCard(target: Box | null, card: { width: number; height: number }, view: { width: number; height: number }, sides: readonly Side[]) {
  const keep = (value: number, size: number, all: number) => Math.max(EDGE, Math.min(value, all - size - EDGE))
  const at = (left: number, top: number, side: Side | null) => ({ left: Math.round(keep(left, card.width, view.width)), top: Math.round(keep(top, card.height, view.height)), side })
  if (!target) return at((view.width - card.width) / 2, (view.height - card.height) / 2, null)
  const right = target.left + target.width, bottom = target.top + target.height
  const middle = { x: target.left + (target.width - card.width) / 2, y: target.top + (target.height - card.height) / 2 }
  const room: Record<Side, boolean> = {
    right: right + GAP + card.width + EDGE <= view.width, left: target.left - GAP - card.width >= EDGE,
    bottom: bottom + GAP + card.height + EDGE <= view.height, top: target.top - GAP - card.height >= EDGE,
    inside: target.width >= card.width + 2 * GAP && target.height >= card.height + BAR + GAP,
  }
  const rest: Side[] = ['right', 'left', 'top', 'bottom', 'inside']
  const side = [...sides, ...rest].find(s => room[s])
  if (side === 'right') return at(right + GAP, middle.y, side)
  if (side === 'left') return at(target.left - GAP - card.width, middle.y, side)
  if (side === 'bottom') return at(middle.x, bottom + GAP, side)
  if (side === 'top') return at(middle.x, target.top - GAP - card.height, side)
  return at(middle.x, side ? bottom - card.height - BAR : middle.y, side ?? null)
}
