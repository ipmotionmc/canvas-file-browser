import { locales, type Locale } from '@core/preferences'
const names: Record<Locale, string> = { 'zh-CN': '简体中文', 'zh-TW': '繁體中文', en: 'English' }
export const languages = locales.map(l => ({ value: l, lang: l, label: names[l] }))
