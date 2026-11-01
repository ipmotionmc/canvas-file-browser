import { useEffect, useRef } from 'react'
import type { FileSource } from '@core/types'
import { CanvasEngine, type Callbacks } from '../canvas/engine'

export interface FileCanvasProps {
  source: FileSource
  callbacks: Callbacks
  onReady?: (engine: CanvasEngine) => void | (() => void)
  id?: string
  className?: string
}

/** The same lifecycle and rendering engine in Electron and the read-only website. */
export function FileCanvas({ source, callbacks, onReady, id, className }: FileCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const current = useRef({ callbacks, onReady })
  current.current = { callbacks, onReady }
  useEffect(() => {
    // Keep event handlers fresh without disposing the scene on each React render.
    const delegate = new Proxy({} as Callbacks, {
      get: (_, key: keyof Callbacks) => (...args: unknown[]) => {
        const handler = current.current.callbacks[key] as ((...args: unknown[]) => unknown) | undefined
        return handler?.(...args)
      },
    })
    const engine = new CanvasEngine(canvas.current!, source, delegate)
    const cleanup = current.current.onReady?.(engine)
    return () => { cleanup?.(); engine.dispose() }
  }, [source])
  return <canvas id={id} className={className} ref={canvas} aria-label="文件目录无限画布" tabIndex={0} />
}
