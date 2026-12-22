/** The editor in the colors of the application, whatever skin it wears. Called again when that changes. */
let given: Record<string, string> = {}
export function paint(theme: string) {
  const root = document.documentElement, style = root.style, dark = theme !== 'light'
  // The library of the page has just put these here. Two of them have another meaning in the editor.
  given = Object.fromEntries(['bg', 'panel', 'text', 'muted', 'line', 'accent'].map((name) => [name, style.getPropertyValue('--' + name).trim() || given[name]]))
  const { bg, panel, text, muted, line, accent } = given, mix = (a: string, part: number, b: string) => `color-mix(in srgb, ${a} ${part}%, ${b})`
  const colors: Record<string, string> = {
    background: bg, foreground: text, card: panel, 'card-foreground': text, popover: panel, 'popover-foreground': text,
    primary: accent, 'primary-foreground': bright(accent) ? '#1b1b1f' : '#ffffff', secondary: mix(text, 6, panel), 'secondary-foreground': text,
    muted: mix(text, 5, panel), 'muted-foreground': muted, accent: mix(text, 11, panel), 'accent-foreground': text,
    border: line, input: line, ring: accent, 'panel-bg': panel, 'panel-header': panel, 'timeline-bg': bg,
    sidebar: panel, 'sidebar-foreground': text, 'sidebar-primary': accent, 'sidebar-accent': mix(text, 8, panel), 'sidebar-border': line, 'sidebar-ring': accent,
    'color-timeline-playhead': accent, 'color-timeline-snap': accent, 'color-timeline-join': accent,
    'color-video-preview-background': dark ? bg : mix(text, 12, bg),
  }
  for (const [name, value] of Object.entries(colors)) style.setProperty('--' + name, value)
  root.classList.toggle('dark', dark)
  ;(globalThis as any).__bohuInk = dark ? '255, 255, 255' : '20, 20, 24'
}
function bright(color: string) {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data
  return r * 0.299 + g * 0.587 + b * 0.114 > 150
}
