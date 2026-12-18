import type { CanvasEngine } from '../canvas/engine'
import { useAgent } from '../agent/store'
import { useUi } from '../ui/store'
import { toast } from '../ui/ops'
import { translate } from '../preferences/translate'
import { usePreferences } from '../preferences/store'
import { createRecordingController } from './controller'

export function desktopRecording(canvas: () => CanvasEngine | null) {
  return createRecordingController(window.desktop.recording, {
    async target() {
      const agent = useAgent.getState(),
        ui = useUi.getState()
      const session = agent.sessions.find((s) => s.id === agent.activeId)
      const path = session?.cwd ?? agent.pendingDirectory ?? ui.root?.path
      if (!path) throw Error('请先打开录制目录')
      if (ui.root?.path !== path) {
        const root = await window.desktop.setRoot(path)
        if (!root) throw Error('无法打开录制目录')
        ui.set({ root, preview: null })
        canvas()?.setRoot(root)
      }
      return { path, sessionId: session?.id }
    },
    frame() {
      const scene = canvas()?.captureScene()
      if (!scene || !scene.viewport.width || !scene.viewport.height) return null
      const ui = useUi.getState()
      return { scene, viewer: ui.preview?.files[ui.preview.index]?.path ?? ui.codeFocus?.path ?? null }
    },
    notify(message, failed) {
      toast(translate(usePreferences.getState().locale, message), { kind: failed ? 'bad' : 'ok' })
    },
  })
}

// Sample paint and tab changes only during a live project episode. No idle IPC loop.
export function observeWork(engine: CanvasEngine) {
  const host = window.desktop.history
  let pending: ReturnType<typeof setTimeout> | undefined
  let connected = true,
    active = false,
    generation = 0
  const sample = () => {
    if (!active || pending) return
    pending = setTimeout(() => {
      pending = undefined
      if (!active || !connected) return
      const scene = engine.captureScene()
      if (!scene?.viewport.width || !scene.viewport.height) return
      const ui = useUi.getState()
      void host
        .scene(scene, ui.preview?.files[ui.preview.index]?.path ?? ui.codeFocus?.path ?? null)
        .catch(() => {})
    }, 185)
  }
  const update = (value: boolean) => {
    ++generation
    active = value
    if (active) sample()
  }
  const off = host.subscribe(update)
  void host
    .active()
    .then((on) => {
      if (connected && !generation) update(on)
    })
    .catch(() => {})
  const remove = engine.subscribePaint(sample)
  const changes = useUi.subscribe((ui, prev) => {
    if (ui.preview !== prev.preview || ui.codeFocus !== prev.codeFocus) sample()
  })
  return () => {
    connected = false
    off()
    remove()
    changes()
    clearTimeout(pending)
  }
}
