import { Puzzle, RotateCw } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Entry } from '@core/types'
import { usePluginText } from './messages'
import { paintPlugin, invalidatePreviews } from './thumbnail'
import './plugins.css'

export function PluginThumbnail({ entry }: { entry: Entry }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d')
    let active = true
    function paint() {
      if (active && ctx) paintPlugin(ctx, entry, { x: 0, y: 0, w: 256, h: 160 }, paint)
    }
    paint()
    return () => { active = false }
  }, [entry])
  return <canvas className="plugin-thumbnail" width={256} height={160} ref={ref} aria-hidden />
}

export function PluginTab({ entry, covered }: { entry: Entry; covered: boolean }) {
  const t = usePluginText()
  const area = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState('')
  const [dirty, setDirty] = useState(false)
  const [attempt, restart] = useState(0)
  const key = useRef('')
  const bridge = window.desktop.plugins
  const digest = entry.plugin!.digest
  useLayoutEffect(() => {
    const id = key.current = crypto.randomUUID()
    const offDirty = bridge.onDirty((value, dirty) => { if (value === id) { setDirty(dirty); if (!dirty) invalidatePreviews() } })
    const off = bridge.onError((value, reason) => { if (value === id) setFailed(reason) })
    bridge.action({ action: 'open', key: id, path: entry.path, digest })
    return () => {
      offDirty()
      off()
      bridge.action({ action: 'close', key: id })
    }
  }, [bridge, entry.path, digest, attempt])

  useLayoutEffect(() => {
    const element = area.current
    if (!element || failed || covered) return
    const id = key.current
    const hide = () => bridge.action({ action: 'hide', key: id })
    const sync = () => {
      const { x, y, width, height } = element.getBoundingClientRect()
      if (!width || !height || document.querySelector('dialog[open]')) return hide()
      bridge.action({ action: 'show', key: id, x, y, width, height })
    }
    const observer = new ResizeObserver(sync)
    observer.observe(element)
    const dialogs = new MutationObserver(sync)
    dialogs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] })
    window.addEventListener('resize', sync)
    sync()
    return () => {
      observer.disconnect()
      dialogs.disconnect()
      window.removeEventListener('resize', sync)
      hide()
    }
  }, [bridge, failed, attempt, covered, entry.path, digest])

  return <section className="plugin-tab">
    <header>
      <Puzzle size={15} color={entry.plugin!.thumbnail.color} />
      <strong>{entry.plugin!.name}</strong>
      <span>{entry.name}</span>
      {dirty && <small>{t('draft')}</small>}
      <button aria-label={t('reload')} title={t('reload')} onClick={() => {
        setFailed('')
        restart(n => n + 1)
      }}><RotateCw size={15} /></button>
    </header>
    <div ref={area}>{failed && <p role="alert">{t('failed')} {failed}</p>}</div>
  </section>
}
