import { createStore } from 'zustand/vanilla'
import type { CanvasScene, RecordingHost, RecordingStatus } from '@core/canvasScene'

export interface RecordingContext {
  target(): Promise<{ path: string; sessionId?: string }>
  frame(): { scene: CanvasScene; viewer: string | null } | null
  notify(message: string, failed?: boolean): void
}

type Snapshot = { status: RecordingStatus; busy: boolean }

/** The application owns the sampler. Panels only subscribe to its state. */
export function createRecordingController(host: RecordingHost, context: RecordingContext, interval = 400) {
  const store = createStore<Snapshot>(() => ({
    status: { active: false, operations: 0, warnings: [] },
    busy: false,
  }))
  let connected = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let sampling: Promise<void> | undefined

  async function capture(status: RecordingStatus) {
    if (!status.active) return
    const frame = context.frame()
    if (frame && frame.scene.root.path === status.root) await host.scene(frame.scene, frame.viewer)
  }
  function schedule() {
    clearTimeout(timer)
    const { status, busy } = store.getState()
    if (connected && status.active && !busy) timer = setTimeout(sample, interval)
  }
  function sample() {
    if (sampling || !connected || store.getState().busy) return
    sampling = host
      .status()
      .then(async (status) => {
        if (!connected) return
        store.setState({ status })
        await capture(status)
      })
      .catch((error) => {
        if (connected) context.notify(String(error), true)
      })
      .finally(() => {
        sampling = undefined
        schedule()
      })
  }
  function connect() {
    connected = true
    sample()
    return () => {
      connected = false
      clearTimeout(timer)
    }
  }
  async function run(action: 'toggle' | 'resume' | 'export') {
    if (store.getState().busy) return
    store.setState({ busy: true })
    clearTimeout(timer)
    try {
      await sampling
      const { status } = store.getState()
      if (action === 'export') {
        if (await host.export()) context.notify('已导出回放包')
      } else if (status.active || (status.error && !status.path)) {
        if (action !== 'toggle') return
        // A failed final canvas sample must not prevent saving earlier events.
        try {
          await capture(status)
        } catch {
          context.notify('未能采集最后一帧，正在保存已有记录', true)
        }
        const saved = await host.stop()
        store.setState({ status: saved.status })
        context.notify(saved.status.messages === 0
          ? '已保存画布回放，未录到对话消息'
          : '录制已保存，可导出回放包')
      } else {
        const { path, sessionId } = await context.target()
        const next = await host[action === 'resume' ? 'resume' : 'start'](path, sessionId)
        if (!next) return
        store.setState({ status: next })
        await capture(next)
      }
    } catch (error) {
      context.notify(String(error), true)
      const status = await host.status().catch(() => null)
      if (status) store.setState({ status })
    } finally {
      store.setState({ busy: false })
      schedule()
    }
  }
  return { store, connect, run }
}
export type RecordingController = ReturnType<typeof createRecordingController>
