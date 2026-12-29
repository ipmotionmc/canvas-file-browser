import { useEffect, useState } from 'react'
import type { Provenance } from '@core/seed'
import { desktop } from '../sources/runtime'

async function snapshot(id: string, index: number, signal: AbortSignal) {
  if (desktop) return new Blob([new Uint8Array(await window.desktop.seeds.snapshot(id, index))])
  const res = await fetch('/api/snapshot?' + new URLSearchParams({ id, index: String(index) }), { signal })
  if (!res.ok) throw Error()
  return res.blob()
}

/** Snapshot bytes are loaded only on demand and never fall back to a changed original. */
export function useSnapshotUrl(id: string, index: number): { url?: string; error?: string } {
  const [state, set] = useState<{ id: string; index: number; url?: string; error?: string }>()
  useEffect(() => {
    const controller = new AbortController()
    let object = ''
    snapshot(id, index, controller.signal).then(blob => {
      if (controller.signal.aborted) return
      object = URL.createObjectURL(blob)
      set({ id, index, url: object })
    }).catch(() => {
      if (!controller.signal.aborted) set({ id, index, error: '快照暂时不可用' })
    })
    return () => {
      controller.abort()
      if (object) URL.revokeObjectURL(object)
    }
  }, [id, index])
  return state?.id === id && state.index === index ? state : {}
}

/** The archived pictures of a record, by path. Clips and recordings load only when opened. */
export function useSnapshotPictures(record?: Provenance) {
  const [state, set] = useState<{ record?: Provenance; urls: Map<string, string> }>({ urls: new Map() })
  useEffect(() => {
    if (!record) return
    const controller = new AbortController(), objects: string[] = []
    record.seed.references.forEach((ref, index) => {
      if (ref.kind !== 'image') return
      snapshot(record.id, index, controller.signal).then(blob => {
        if (controller.signal.aborted) return
        const url = URL.createObjectURL(blob)
        objects.push(url)
        set(old => ({ record, urls: new Map(old.record === record ? old.urls : []).set(ref.path, url) }))
      }).catch(() => { /* Opening it says why. */ })
    })
    return () => {
      controller.abort()
      objects.forEach(url => URL.revokeObjectURL(url))
    }
  }, [record])
  return state.record === record ? state.urls : undefined
}
