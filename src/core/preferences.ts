import { parseAppearance, type Appearance } from './skins'
import { parseHiddenFolders } from './folderVisibility'

export const locales = ['zh-CN', 'zh-TW', 'en'] as const
export type Locale = (typeof locales)[number]
export const preferenceOptions = {
  theme: ['system', 'light', 'dark'],
  language: ['system', ...locales],
  replyLanguage: ['auto', ...locales],
  textSize: [14, 16, 18],
  showSessionList: [true, false],
  reduceMotion: [false, true],
  grid: [true, false],
  captions: [true, false],
  zoomSpeed: [1, 0.7, 1.35],
  showMinimap: [true, false],
  snapToNodes: [true, false],
  overviewStacks: [false, true],
  wheelMode: ['auto', 'mouse', 'trackpad'],
} as const

export type Preferences = Appearance & { [K in keyof typeof preferenceOptions]: (typeof preferenceOptions)[K][number] } & { hiddenFolders: string[]; sessionListWidth: number | null; sessionDrawerWidth: number | null }

export function parsePreferences(raw: unknown): Preferences {
  const data = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const options = Object.fromEntries(
    Object.entries(preferenceOptions).map(([key, choices]) => [
      key,
      (choices as readonly unknown[]).includes(data[key]) ? data[key] : choices[0],
    ])
  ) as Pick<Preferences, keyof typeof preferenceOptions>
  const parseWidth = (width: unknown) => typeof width === 'number' && Number.isFinite(width) && width >= 182 && width <= 380
    ? Math.round(width) : null
  return {
    ...options, ...parseAppearance(data), sessionListWidth: parseWidth(data.sessionListWidth), sessionDrawerWidth: parseWidth(data.sessionDrawerWidth),
    hiddenFolders: parseHiddenFolders(data.hiddenFolders),
  }
}

export function resolveLocale(language: Preferences['language'], languages: readonly string[]): Locale {
  if (language !== 'system') return language
  for (const code of languages) {
    if (/^en(?:-|$)/i.test(code)) return 'en'
    if (/^zh(?:-|$)/i.test(code)) {
      if (/-Hans\b/i.test(code)) return 'zh-CN'
      return /-(Hant|TW|HK|MO)\b/i.test(code) ? 'zh-TW' : 'zh-CN'
    }
  }
  return 'en'
}

export function replyInstruction(locale?: Locale) {
  if (!locale) return ''
  const label = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English' }[locale]
  return '本轮对话回复语言优先使用 ' + label + '。用户明确指定的语言优先。保留作品、文件及提示词各自要求的语言。'
}
