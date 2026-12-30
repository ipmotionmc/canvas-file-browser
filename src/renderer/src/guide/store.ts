import { create } from 'zustand'

const PENDING = 'bohu.guide.pending', SAMPLE = 'bohu.sample'
const read = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string | null) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) } catch { /* Shown again at worst. */ } }

/** The step on screen, or null while the guide is away. */
export const useGuide = create<{ at: number | null }>(() => ({ at: null }))

/** For people who are new here: once the workbench is there. Quitting halfway brings it back next time. */
export const askForGuide = () => write(PENDING, '1')
export const guideIsPending = () => read(PENDING) === '1'
export const startGuide = () => useGuide.setState({ at: 0 })
export const endGuide = () => { write(PENDING, null); useGuide.setState({ at: null }) }

/** Makes the sample project if needed. Opening it is up to who asked. */
export async function samplePath(locale: string) {
  const path = await window.desktop.sample(locale)
  write(SAMPLE, path)
  return path
}
export const isSample = (path?: string) => !!path && read(SAMPLE) === path
