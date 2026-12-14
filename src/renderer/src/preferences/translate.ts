import type { Locale } from '@core/preferences'
import { messages } from './messages'

export function translate(locale: Locale, source: string) {
  if (locale === 'zh-CN' || !Object.hasOwn(messages, source)) return source
  return messages[source][locale === 'en' ? 0 : 1]
}
