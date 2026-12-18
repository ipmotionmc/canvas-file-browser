import { useEffect, useState } from 'react'
import { desktop } from '../sources/runtime'

/** Snapshot bytes are loaded only on demand and never fall back to a changed original. */
export function useSnapshotUrl(id: string, index: number): { url?: string; error?: string } {
  const [state, set] = useState<{ id: string; index: number; url?: string; error?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    let object = ''
    async function load() {
      let blob: Blob
      if (desktop) {
        const bytes = await window.desktop.seeds.snapshot(id, index)
        blob = new Blob([new Uint8Array(bytes)])
      } else {
        const res = await fetch('/api/snapshot?' + new URLSearchParams({ id, index: String(index) }), {
          signal: controller.signal,
        })
        if (!res.ok) throw Error()
        blob = await res.blob()
      }
      if (controller.signal.aborted) return
      object = URL.createObjectURL(blob)
      set({ id, index, url: object })
    }
    void load().catch(() => {
      if (!controller.signal.aborted) set({ id, index, error: '快照暂时不可用' })
    })
    return () => {
      controller.abort()
      if (object) URL.revokeObjectURL(object)
    }
  }, [id, index])
  return state?.id === id && state.index === index ? state : {}
}
