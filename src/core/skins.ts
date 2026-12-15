// Shared by the DOM and the 2D renderer. Skin files are data only. Never
// interpolate arbitrary CSS, selectors or URLs from an imported palette.
export type Skin = {
  name: string
  dark: boolean
  accent: string
  panel: string
  sidebar: string
  canvas: string
}
export const skins = {
  jade: {
    name: '松石',
    dark: false,
    accent: '#16836b',
    panel: '#ffffff',
    sidebar: '#f1f6f5',
    canvas: '#f3f7f6',
  },
  moon: {
    name: '月白',
    dark: false,
    accent: '#3478f6',
    panel: '#ffffff',
    sidebar: '#f2f4f8',
    canvas: '#f7f8fa',
  },
  paper: {
    name: '暖纸',
    dark: false,
    accent: '#98704d',
    panel: '#fffdf8',
    sidebar: '#f2eee6',
    canvas: '#f6f3ed',
  },
  graphite: {
    name: '石墨',
    dark: true,
    accent: '#a8a5f9',
    panel: '#232327',
    sidebar: '#1d1d21',
    canvas: '#191a1d',
  },
  midnight: {
    name: '午夜',
    dark: true,
    accent: '#79a7ff',
    panel: '#182132',
    sidebar: '#121a28',
    canvas: '#10141d',
  },
} satisfies Record<string, Skin>
const skinIds = Object.keys(skins) as (keyof typeof skins)[]
export type Appearance = {
  lightSkin: string
  darkSkin: string
  customSkins: (Skin & { id: string })[]
  accentColor: string | null
  canvasColor: string | null
}
export const hexColor = (value: unknown) =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null

function luminance(hex: string) {
  const channel = (i: number) => {
    const n = parseInt(hex.slice(i, i + 2), 16) / 255
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4
  }
  return channel(1) * 0.2126 + channel(3) * 0.7152 + channel(5) * 0.0722
}

function parseSkin(value: unknown): Skin | undefined {
  if (!value || typeof value !== 'object') return
  const v = value as Record<string, unknown>
  const { dark } = v
  if (typeof dark !== 'boolean') return
  const panel = hexColor(v.panel),
    sidebar = hexColor(v.sidebar),
    canvas = hexColor(v.canvas)
  if (!panel || !sidebar || !canvas) return
  if (![panel, sidebar].every((c) => (dark ? luminance(c) < 0.12 : luminance(c) > 0.55))) return
  const name = typeof v.name === 'string' ? v.name.trim() : ''
  const accent = hexColor(v.accent)
  if (name && name.length <= 36 && !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(name) && accent)
    return { name, accent, panel, sidebar, canvas, dark }
}
export const maxSkins = 12
export const builtins = skinIds.map((id) => ({ ...skins[id], id }))
function findSkin(id: unknown, customSkins: Appearance['customSkins'] | undefined, dark: boolean) {
  const skin = builtins.find((s) => s.id === id) ?? customSkins?.find((s) => s.id === id)
  if (skin && skin.dark === dark) return skin
  const fallback = dark ? 'graphite' : 'jade'
  return { ...skins[fallback], id: fallback }
}
export function parseAppearance(raw: Record<string, unknown>): Appearance {
  const customSkins: Appearance['customSkins'] = []
  if (Array.isArray(raw.customSkins))
    for (const value of raw.customSkins.slice(0, maxSkins)) {
      const skin = parseSkin(value)
      if (
        skin &&
        typeof value.id === 'string' &&
        /^local-[a-z0-9-]{1,50}$/i.test(value.id) &&
        !customSkins.some((s) => s.id === value.id)
      )
        customSkins.push({ ...skin, id: value.id })
    }
  return {
    lightSkin: findSkin(raw.lightSkin, customSkins, false).id,
    darkSkin: findSkin(raw.darkSkin, customSkins, true).id,
    customSkins,
    accentColor: hexColor(raw.accentColor),
    canvasColor: hexColor(raw.canvasColor),
  }
}
export function decodeSkin(raw: string) {
  if (raw.length > 16384) return
  try {
    const value = JSON.parse(raw)
    if (value?.format === 'file-canvas/skin' && value.version === 1) return parseSkin(value)
  } catch {
    return
  }
}

function selectedSkin(options: Partial<Appearance>, dark: boolean) {
  return findSkin(dark ? options.darkSkin : options.lightSkin, options.customSkins, dark)
}

export function encodeSkin(options: Appearance, dark: boolean) {
  const { name, accent, panel, sidebar, canvas } = selectedSkin(options, dark)
  return JSON.stringify(
    {
      format: 'file-canvas/skin',
      version: 1,
      name,
      dark,
      panel,
      sidebar,
      accent: options.accentColor ?? accent,
      canvas: options.canvasColor ?? canvas,
    },
    null,
    2
  )
}

function mix(a: string, b: string, fraction: number) {
  return (
    '#' +
    [1, 3, 5]
      .map((i) => {
        const start = parseInt(a.slice(i, i + 2), 16),
          end = parseInt(b.slice(i, i + 2), 16)
        return Math.round(start + (end - start) * fraction)
          .toString(16)
          .padStart(2, '0')
      })
      .join('')
  )
}
export function contrast(a: string, b: string) {
  const x = luminance(a) + 0.05,
    y = luminance(b) + 0.05
  return Math.max(x / y, y / x)
}
function readable(color: string, background: string, minimum = 4.5) {
  const edge = luminance(background) < 0.17913 ? '#ffffff' : '#000000'
  for (let i = 0; i < 20; i++) {
    const c = i === 0 ? color : mix(color, edge, i / 20)
    if (contrast(c, background) >= minimum) return c
  }
  return edge
}

// Compute once on preference changes, never during frame rendering.
export function resolveSkin(options: Partial<Appearance>, dark: boolean) {
  const skin = selectedSkin(options, dark)
  const { panel, sidebar, canvas, id } = skin
  const brand = options.accentColor ?? skin.accent
  const base = dark ? '#eff3fa' : '#1e252f'
  const ink = readable(base, panel)
  const baseSurface = contrast(ink, sidebar) < contrast(ink, panel) ? sidebar : panel
  const muted = readable(mix(ink, panel, 0.38), baseSurface)
  const accent = readable(brand, baseSurface, 5)
  const wash = mix(panel, accent, dark ? 0.14 : 0.08)
  const ui = {
    panel,
    sidebar,
    ink,
    muted,
    accent,
    wash,
    brand,
    dark,
    body: mix(ink, panel, 0.15),
    line: mix(panel, ink, 0.13),
    strongLine: mix(panel, ink, 0.26),
    surface: mix(sidebar, panel, 0.28),
    inset: mix(panel, ink, 0.075),
    hover: mix(panel, ink, 0.06),
    solid: readable(brand, '#ffffff'),
    warm: readable('#bb612c', panel),
    warmWash: mix(panel, '#de863b', 0.12),
  }
  const background = options.canvasColor ?? canvas
  const night = luminance(background) < 0.17913
  const paper = mix(background, night ? '#262a32' : '#ffffff', 0.91)
  const text = night ? '#e2e8f0' : '#303e52'
  const focus = readable(brand, background, 4.5)
  const table = mix(paper, brand, night ? 0.14 : 0.095)
  const focusInk = readable(brand, paper)

  const board = {
    background,
    dark: night,
    paper,
    focus,
    focusInk,
    onFocus: readable('#ffffff', focus),
    title: readable(text, background),
    dot: mix(background, night ? '#edf3ff' : '#273952', night ? 0.32 : 0.28),
    secondary: readable(mix(text, background, 0.3), background),
    border: mix(paper, text, 0.16),
    body: mix(paper, text, 0.82),
    text,
    folder: mix(background, paper, 0.53),
    folderEnd: mix(background, text, 0.055),
    active: mix(paper, focus, 0.1),
    line: mix(paper, text, 0.24),
    table,
    tableInk: readable(brand, table),
    stripe: mix(paper, text, 0.035),
    mark: mix(paper, focusInk, 0.49),
    warning: readable('#bf6635', background),
  }
  return { id, ui, board }
}
export type BoardColors = ReturnType<typeof resolveSkin>['board']
export const defaultBoard = resolveSkin({}, false).board
