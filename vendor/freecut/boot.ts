/** What people chose must be there before the editor's modules read it. */
import names from './names.json'
import { paint } from './theme'
declare const bohu: any
performance.mark('boot')
const { locale, theme } = await bohu.ready
performance.mark('connected')
paint(theme)
bohu.on('theme', (value: any) => paint(value.theme))
const store = localStorage as any
store.load(await bohu.storage.get('ui'))
performance.mark('stored')
store.setItem('i18nextLng', String(locale ?? 'zh').startsWith('zh') ? 'zh' : 'en')
const known: Record<string, string> = store.getItem('i18nextLng') === 'zh' ? { ...names, 'Main timeline': '主时间线' } : { 'Main timeline': 'Main' }
;(globalThis as any).__bohuName = (name: string) => known[name] ?? name
let timer: any
store.changed = () => { clearTimeout(timer); timer = setTimeout(() => void bohu.storage.set('ui', store.all()), 800) }
await import('./editor')
export {}
