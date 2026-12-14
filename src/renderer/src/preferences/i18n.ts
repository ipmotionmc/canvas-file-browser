import { usePreferences } from './store'
import { translate } from './translate'

const translators = {
  'zh-CN': (s: string) => s,
  en: (s: string) => translate('en', s),
  'zh-TW': (s: string) => translate('zh-TW', s),
}

export function useT() {
  return usePreferences((state) => translators[state.locale])
}
