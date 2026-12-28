import { useEffect, useRef, useState } from 'react'
import type { RuntimeStatus, RuntimeTool } from '@core/runtime'
import { native } from '../sources/runtime'

/** The copy of a tool this app installs: its state, live, and what can be done with it. */
export function useRuntime(tool: RuntimeTool, changed?: (status: RuntimeStatus) => void) {
  const [status, setStatus] = useState<RuntimeStatus>()
  const latest = useRef(changed)
  latest.current = changed
  const api = native ? window.desktop.runtime : undefined
  useEffect(() => {
    if (!api) return
    let active = true
    const off = api.listen(next => {
      if (next.tool !== tool || !active) return
      setStatus(previous => {
        // Tell the caller once the program is ready or its choice changed, so it detects again.
        if (previous && (previous.state !== next.state || previous.preferred !== next.preferred) &&
            (next.state === 'installed' || next.state === 'absent')) latest.current?.(next)
        return next
      })
    })
    api.status(tool).then(next => { if (active) setStatus(next) }, () => {})
    return () => { active = false; off() }
  }, [api, tool])
  const busy = status?.state === 'downloading' || status?.state === 'unpacking'
  const available = !!api && !!status && status.state !== 'unsupported'
  const run = (work: Promise<RuntimeStatus>) => { work.then(setStatus, () => {}) }
  return {
    status, busy, available,
    megabytes: status?.size ? Math.round(status.size / 1e6) : 0,
    install: () => api && run(api.install(tool)),
    cancel: () => { void api?.cancel(tool) },
    remove: () => api && run(api.remove(tool)),
    use: (value: boolean) => api && run(api.use(tool, value)),
    /** Reads the newest manifest now and upgrades installed tools; resolves when done. */
    check: async () => { if (!api) return; const all = await api.check(); const mine = all.find(x => x.tool === tool); if (mine) setStatus(mine) },
  }
}
