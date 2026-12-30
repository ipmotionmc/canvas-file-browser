import type { PluginStatus } from '@core/plugins'
import type { PluginProcess } from './process'
import type { ActivePlugin } from './store'

/** Waits between tries to bring a background process back. After the last one it stays down until somebody acts. */
const RETRY = [2000, 10_000, 30_000, 60_000]
const STEADY = 5 * 60_000

export interface AppHooks {
  /** Makes the process without starting it. */
  process(plugin: ActivePlugin, on: { event(name: string, value: unknown): void; log(text: string): void; state(running: boolean, problem?: string): void }): Promise<PluginProcess>
  event(run: AppRun, name: string, value: unknown): void
  note(key: string, kind: 'log' | 'start' | 'stop' | 'error', text: string): void
  changed(): void
}

/** One application while it is enabled: its pages on every device share one process. */
export class AppRun {
  readonly pages = new Set<string>()
  backend: PluginStatus['backend'] = 'off'
  since?: number
  error?: string
  private made?: Promise<PluginProcess>
  private tries = 0
  private timer?: NodeJS.Timeout
  private closed = false
  /** @param before ends once the one it replaces is gone. That one may hold a file or a port, or still be saving. */
  constructor(readonly plugin: ActivePlugin, private hooks: AppHooks, private retry = RETRY, private before: Promise<unknown> = Promise.resolve()) {}
  private get background() { return !!this.plugin.manifest.app?.background }

  private set(backend: PluginStatus['backend'], error?: string) {
    this.backend = backend
    this.error = error
    this.since = Date.now()
    this.hooks.changed()
  }
  /** The same process for everybody who asks, also when they ask at once. */
  process() {
    if (this.closed) return Promise.reject(Error('插件已关闭'))
    return this.made ??= this.before.then(() => this.hooks.process(this.plugin, {
      event: (name, value) => this.hooks.event(this, name, value),
      log: (text) => this.hooks.note(this.plugin.key, 'log', text),
      state: (running, problem) => {
        if (running) { this.hooks.note(this.plugin.key, 'start', '后台已启动'); return this.set('running') }
        if (problem) this.hooks.note(this.plugin.key, 'error', '后台意外退出：' + problem)
        else this.hooks.note(this.plugin.key, 'stop', '后台已停止')
        if (problem && this.background && !this.closed) this.again(problem)
        else this.set(problem ? 'failed' : 'off', problem)
      },
    })).catch((error) => { this.made = undefined; throw error })
  }
  /** Starts what runs without a page. Also after somebody stopped it or it gave up. */
  start() {
    clearTimeout(this.timer)
    this.tries = 0
    return this.launch()
  }
  private async launch() {
    if (this.closed || !this.plugin.manifest.main) return
    const process = await this.process()
    await process.launch().catch((error) => { if (this.backend !== 'waiting' && !this.closed) this.set('failed', (error as Error).message) })
  }
  private again(problem: string) {
    if (this.backend === 'running' && Date.now() - (this.since ?? 0) > STEADY) this.tries = 0
    const wait = this.retry[this.tries++]
    if (wait === undefined) return this.set('failed', problem)
    this.set('waiting', problem)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.launch().catch(() => {}), wait).unref()
  }
  /** Until it is asked something, or for a background process until it is started again. */
  async stop() {
    clearTimeout(this.timer)
    await (await this.made?.catch(() => undefined))?.stop()
    if (this.backend !== 'off') this.set('off')
  }
  async close() {
    this.closed = true
    clearTimeout(this.timer)
    await (await this.made?.catch(() => undefined))?.close()
  }
  status(): PluginStatus { return { pages: this.pages.size, backend: this.backend, ...(this.since && { since: this.since }), ...(this.error && { error: this.error }) } }
}

/** Follows the list of enabled plugins. What is not there any more, or is different now, does not go on running. */
export class AppRuns {
  private runs = new Map<string, AppRun>()
  private ending = new Set<Promise<void>>()
  constructor(private hooks: AppHooks) {}
  get(key: string) { return this.runs.get(key) }
  /** @returns keys whose old run is over, so pages opened from it are too. */
  sync(active: ActivePlugin[]) {
    const now = new Map(active.filter((p) => p.manifest.app).map((p) => [p.key, p])), over: AppRun[] = [], ends = new Map<string, Promise<void>>()
    for (const [key, run] of this.runs) if (now.get(key)?.digest !== run.plugin.digest) {
      this.runs.delete(key)
      over.push(run)
      const end = run.close().catch(() => {}).finally(() => this.ending.delete(end))
      this.ending.add(end)
      ends.set(key, end)
    }
    for (const [key, plugin] of now) if (!this.runs.has(key)) {
      const run = new AppRun(plugin, this.hooks, undefined, ends.get(key))
      this.runs.set(key, run)
      if (plugin.manifest.app!.background) void run.start().catch(() => {})
    }
    if (over.length) this.hooks.changed()
    return over
  }
  status(): Record<string, PluginStatus> { return Object.fromEntries([...this.runs].map(([key, run]) => [key, run.status()])) }
  async close() {
    const all = [...this.runs.values()]
    this.runs.clear()
    await Promise.all([...all.map((run) => run.close().catch(() => {})), ...this.ending])
  }
}
