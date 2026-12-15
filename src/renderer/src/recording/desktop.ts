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
