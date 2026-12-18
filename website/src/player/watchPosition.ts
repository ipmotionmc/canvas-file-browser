import { useEffect, useRef } from 'react'
import type { ReplayCase } from '../cases'
import { formatTime } from './format'
import type { Controller } from './useReplayController'

// Only the published case identity and playhead live in this tab. Never store
// files, transcripts, imported projects or the host's embedded playback state.
const key = (item: ReplayCase) => ['replay.position', item.id, item.duration].join(':')
const relevant = (time: number, duration: number) => time >= 5000 && time < duration - 2000

export function watchPosition(item: ReplayCase) {
  try {
    const saved = sessionStorage.getItem(key(item))
    if (!saved) return
    const { time, duration } = JSON.parse(saved)
    if (
      Number.isFinite(time) &&
      Number.isFinite(duration) &&
      formatTime(duration) === item.duration &&
      relevant(time, duration)
    )
      return time as number
  } catch {
    // Browsers can disallow session storage.
  }
}

export function useWatchPosition(item: ReplayCase | undefined, c: Controller) {
  const current = useRef(c)
  current.current = c
  function save() {
    const { time, duration, original, edit, recommended } = current.current
    if (!item || original || edit !== recommended) return
    try {
      if (relevant(time, duration))
        sessionStorage.setItem(key(item), JSON.stringify({ time: Math.floor(time), duration }))
      else sessionStorage.removeItem(key(item))
    } catch {
      // Leaving the player must always work.
    }
  }
  useEffect(() => {
    if (!item) return
    window.addEventListener('pagehide', save)
    return () => window.removeEventListener('pagehide', save)
  }, [item])
  return save
}
