import { create } from 'zustand'
import { useAgent } from '../agent/store'
import { useUi } from '../ui/store'
import { phone } from '../sources/runtime'
import { goBack, isMobile, turn } from './nav'
import type { PhoneTab } from './PhoneTabs'

/** iOS throws a page away while the phone is locked. Coming back goes on where it was, not at the list. */
function startAtList() {
  try { return sessionStorage.getItem('bohu.phone') !== 'inside' } catch { return true }
}
/** One page at a time. The canvas, the files and an open conversation follow from the state that the desktop has as
 * well; this adds what only a phone has: the list of conversations and the page with everything else as pages. */
export const usePages = create<{
  list: boolean; more: boolean
  /** The conversations were left inside one, and show it again when their tab is chosen. */
  reading: boolean
  /** What a conversation opened lies on top of it, and going back returns to it. */
  over?: 'canvas' | 'file'
  files: 'grid' | 'list' | 'gallery'
}>(() => ({ list: phone && startAtList(), more: false, reading: false, files: 'grid' }))

export function showTab(tab: PhoneTab) {
  const pages = usePages.getState(), { view, setView } = useAgent.getState(), ui = useUi.getState()
  if (tab === 'more') return usePages.setState({ more: true })
  if (tab === 'chats') {
    const list = !pages.reading || pages.list
    usePages.setState({ more: false, list, over: undefined })
    if (!list) setView('conversation')
    return
  }
  if (view !== 'split') setView('split')
  usePages.setState({ more: false, list: false, over: undefined, reading: view === 'conversation' && !pages.list || pages.reading })
  const mode = tab === 'canvas' ? 'canvas' : pages.files
  if (ui.mode !== mode || ui.preview) ui.set({ mode, preview: null })
}
/** From a conversation to its canvas, and back again. */
export const showCanvas = () => { usePages.setState({ list: false, more: false }); turn('in', () => useAgent.getState().setView('split')) }
/** Something is about to be shown on the canvas or in a conversation, wherever it was asked for. */
export const leaveLists = () => { if (isMobile()) usePages.setState({ list: false, more: false }) }
export function closeFile() {
  const from = usePages.getState().over === 'file'
  useUi.getState().set({ preview: null })
  if (from) useAgent.getState().setView('conversation')
}
export { goBack }

if (phone) {
  usePages.subscribe(({ list }) => { try { sessionStorage.setItem('bohu.phone', list ? 'list' : 'inside') } catch { /* It starts at the list then. */ } })
  useAgent.subscribe((now, before) => {
    if (now.view === before.view || !isMobile()) return
    if (now.view === 'conversation') usePages.setState({ over: undefined, reading: true })
    else if (before.view === 'conversation' && !usePages.getState().list) usePages.setState({ over: 'canvas' })
  })
  useUi.subscribe((now, before) => { if (now.mode !== before.mode && now.mode !== 'canvas') usePages.setState({ files: now.mode }) })
}
