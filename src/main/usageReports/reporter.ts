import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { UsageEvent, UsageEvents, UsageReportsState } from '@core/usageReports'

interface Report { id: string; name: UsageEvent; at: number; props?: Record<string, string>; value?: number }
/** What stays between two runs. install is made up here and says nothing about the computer or its user. */
interface Saved { on: boolean; told: boolean; install?: string; version?: string; day?: string; waiting: Report[] }
export interface Batch { install: string; version: string; os: string; reports: Report[] }
/** done: counted. again: nobody answered, so it is tried later. never: it will not be taken. */
export type Sent = 'done' | 'again' | 'never'

const KEEP = 300, BATCH = 50, OLD = 72 * 3600_000
const day = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` }

/** Counts what happens in the client, for the numbers on how it is used. Losing some is fine; getting in the way is not. */
export class UsageReporter {
  private saved: Saved = { on: true, told: false, waiting: [] }
  private sending = false

  constructor(private file: string, private about: { version: string; os: string }, private post: (batch: Batch) => Promise<Sent>, private now = Date.now) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<Saved>
      this.saved = { on: raw.on !== false, told: raw.told === true, install: typeof raw.install === 'string' ? raw.install : undefined, version: raw.version, day: raw.day, waiting: Array.isArray(raw.waiting) ? raw.waiting.slice(-KEEP) : [] }
    } catch { /* the first run */ }
  }

  get state(): UsageReportsState { return { available: true, on: this.saved.on, told: this.saved.told } }

  say<K extends UsageEvent>(name: K, props: UsageEvents[K], seconds?: number) {
    if (!this.saved.on) return
    this.saved.waiting.push({ id: randomUUID(), name, at: this.now(), ...(Object.keys(props).length && { props: { ...props } as Record<string, string> }), ...(seconds && { value: Math.round(seconds) }) })
    if (this.saved.waiting.length > KEEP) this.saved.waiting.shift()
  }

  /** The client is being used: once a day, and what version it came from after an update. */
  used() {
    const { version, day: last } = this.saved, today = day(this.now())
    if (version !== this.about.version) {
      if (version) this.say('update_done', { from: version })
      this.saved.version = this.about.version
    }
    if (last === today) return
    this.saved.day = today
    this.say('app_open', {})
  }

  /** The person has seen what is counted. */
  tell() { if (!this.saved.told) { this.saved.told = true; this.save() } }

  /** Turned off, nothing is kept: not what waits, nor the number. Turned on again, it is a new installation. */
  turn(on: boolean) {
    if (on === this.saved.on) return
    this.saved = { on, told: true, waiting: [], version: this.about.version }
    if (on) this.used()
    this.save()
  }

  async send() {
    if (this.sending || !this.saved.on || !this.saved.told) return
    this.sending = true
    try {
      for (;;) {
        const { saved } = this, oldest = this.now() - OLD
        saved.waiting = saved.waiting.filter(report => report.at >= oldest)
        const reports = saved.waiting.slice(0, BATCH)
        if (!reports.length) return
        saved.install ??= randomUUID()
        const answer = await this.post({ install: saved.install, ...this.about, reports }).catch((): Sent => 'again')
        // Turned off meanwhile: there is nothing left to go on with.
        if (this.saved !== saved || answer === 'again') return
        const gone = new Set(reports.map(report => report.id))
        saved.waiting = saved.waiting.filter(report => !gone.has(report.id))
        this.save()
      }
    } finally { this.sending = false }
  }

  /** Also called as the client quits, so nothing here waits. */
  save() {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file + '.tmp', JSON.stringify(this.saved), { mode: 0o600 })
      renameSync(this.file + '.tmp', this.file)
    } catch { /* counted again next time, or not at all */ }
  }
}
