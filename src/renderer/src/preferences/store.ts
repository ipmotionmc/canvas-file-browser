import { resolveSkin } from '@core/skins'
import { PRODUCT_NAME } from '@core/brand'
import { translate } from './translate'
import { create } from 'zustand'
import { parsePreferences, resolveLocale, type Preferences } from '@core/preferences'

export const storageKey = 'workbench.preferences.v1'
function read() {
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved) return parsePreferences(JSON.parse(saved))
    const legacy = Object.fromEntries(
      ['showMinimap', 'snapToNodes', 'overviewStacks'].map((key) => [
        key,
        localStorage.getItem(key) === null ? undefined : localStorage.getItem(key) === 'true',
      ])
    )
    return parsePreferences({ ...legacy, wheelMode: localStorage.getItem('wheelMode') })
  } catch {
    return parsePreferences(null)
  }
}

function resolve(settings: Preferences) {
  const dark =
    settings.theme === 'system'
      ? typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
      : settings.theme === 'dark'
  const languages = typeof navigator !== 'undefined' ? (navigator.languages ?? [navigator.language]) : ['zh-CN']
  return { settings, dark, palette: resolveSkin(settings,dark), locale: resolveLocale(settings.language, languages) }
}

export const usePreferences = create(() => ({ ...resolve(read()), temporary: false }))

export function changePreferences(update: Partial<Preferences>) {
  const settings = parsePreferences({ ...usePreferences.getState().settings, ...update })
  let temporary = false
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings))
  } catch {
    temporary = true
  }
  usePreferences.setState({ ...resolve(settings), temporary })
}

export function installPreferences() {
  const root = document.documentElement
  function apply({ dark, locale, settings, palette }: ReturnType<typeof resolve>) {
    root.lang = locale
    root.dataset.skin = palette.id
    for (const group of ['ui', 'board'] as const) {
      for (const [key, value] of Object.entries(palette[group])) {
        if (typeof value === 'string') root.style.setProperty('--' + group + '-' + key, value)
      }
    }
    document.title = translate(locale, PRODUCT_NAME)
    root.dataset.theme = dark ? 'dark' : 'light'
    root.dataset.motion = settings.reduceMotion ? 'reduce' : 'system'
    root.style.setProperty('--chat-size', settings.textSize + 'px')
  }
  const media = matchMedia('(prefers-color-scheme: dark)')
  const refresh = () => usePreferences.setState(resolve(usePreferences.getState().settings))
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null)
      usePreferences.setState({ ...resolve(read()), temporary: false })
  }
  apply(usePreferences.getState())
  const unsubscribe = usePreferences.subscribe(apply)
  media.addEventListener('change', refresh)
  window.addEventListener('languagechange', refresh)
  window.addEventListener('storage', onStorage)
  return () => {
    unsubscribe()
    media.removeEventListener('change', refresh)
    window.removeEventListener('languagechange', refresh)
    window.removeEventListener('storage', onStorage)
  }
}
