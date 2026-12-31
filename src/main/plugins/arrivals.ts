import type { PluginProgress } from '@core/plugins'
import { download, type Download } from '../runtime/download'
import { downloadMeter } from '../updates/meter'

const STILL = 3000
/** How far each plugin is on its way here, for lists that show it. They are told a few times a second at most. */
export class Arrivals {
  private all = new Map<string, PluginProgress>()
  constructor(private told: () => void) {}
  get(id: string) { return this.all.get(id) }
  private set(id: string, progress: PluginProgress) { this.all.set(id, progress); this.told() }
  /** Its turn may come later. */
  expect(id: string, total: number) { this.set(id, { state: 'waiting', progress: 0, received: 0, total, speed: 0 }) }
  over(id: string) { this.all.delete(id); this.told() }

  /** Brings an archive here. After that its files are still to be checked and put in place. */
  async fetch(id: string, origin: string, pkg: Download, file: string, signal: AbortSignal) {
    let meter: ReturnType<typeof downloadMeter> | undefined, last = 0
    const start = () => downloadMeter((now) => this.set(id, { ...now, state: Date.now() - last >= STILL ? 'still' : 'downloading' }))
    const halt = () => { meter?.stop(); meter = undefined }
    try {
      await download(origin, pkg, file, signal, (_, received) => { last = Date.now(); (meter ??= start()).add(received, pkg.size) }, undefined, () => {
        // What the old connection did says nothing about the next one.
        halt()
        this.set(id, { ...this.all.get(id)!, state: 'retrying', speed: 0 })
      })
    } finally { halt() }
    this.set(id, { state: 'unpacking', progress: 100, received: pkg.size, total: pkg.size, speed: 0 })
  }
}
