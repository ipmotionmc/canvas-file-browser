import type { ReplayCamera } from '../../../src/core/operations'

type Frame = { width: number; height: number }
export interface CameraPort {
  applyCamera(view: ReplayCamera, frame: Frame): void
  cameraView(frame: Frame): ReplayCamera | null
}
const sameView = (a: ReplayCamera, b: ReplayCamera) => Math.abs(a.x - b.x) < 1e-7 && Math.abs(a.y - b.y) < 1e-7 && Math.abs(a.zoom - b.zoom) < 1e-9

/** Explicitly distinguish host playback from user input. A React echo must never
 * restart/cancel the engine's active gesture or navigation animation. */
export class CameraBinding {
  private reported: ReplayCamera | null = null
  private frame: Frame
  constructor(private port: CameraPort, frame: Frame, private onInput: (view: ReplayCamera) => void) { this.frame = { ...frame } }
  receive(view: ReplayCamera, frame: Frame, playing: boolean) {
    const resized = frame.width !== this.frame.width || frame.height !== this.frame.height
    this.frame = { ...frame }
    if (!playing && !resized && this.reported && sameView(this.reported, view)) return
    this.reported = null
    this.port.applyCamera(view, this.frame)
  }
  input() {
    const view = this.port.cameraView(this.frame)
    if (!view) return
    this.reported = { ...view }
    this.onInput(view)
  }
}
