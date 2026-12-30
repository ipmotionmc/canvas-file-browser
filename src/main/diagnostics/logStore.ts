import { appendFileSync, mkdirSync, promises as fs } from 'node:fs'
import { join } from 'node:path'
import { LOG_BYTES, LOG_DAYS } from '@core/diagnostics'

export type Level = 'info' | 'warn' | 'error'
interface Options { redact?: (text: string) => string; now?: () => Date; days?: number; bytes?: number; part?: number }
const NAME = /^(\d{4}-\d\d-\d\d)(?:\.(\d+))?\.log$/, LONGEST = 6000
const pad = (n: number, size = 2) => String(n).padStart(size, '0')
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`

/** One text file a day. Old days and everything over the limit are deleted, so nobody has to think about it. */
export class LogStore {
  private waiting: string[] = []
  private timer?: NodeJS.Timeout
  private tail: Promise<unknown> = Promise.resolve()
  private last?: { key: string; count: number }
  private current?: { day: string; part: number; bytes: number }
  private options: Required<Options>
  constructor(readonly directory: string, options: Options = {}) {
    this.options = { redact: text => text, now: () => new Date(), days: LOG_DAYS, bytes: LOG_BYTES, part: 5 * 1024 * 1024, ...options }
  }

  write(level: Level, area: string, text: string, data?: object) {
    let line: string
    try { line = this.options.redact(text + (data ? ' ' + JSON.stringify(data) : '')) } catch { return }
    if (line.length > LONGEST) line = line.slice(0, LONGEST) + ` …(${line.length})`
    // Something that fails in a loop would push everything else out.
    const key = level + area + line
    if (this.last?.key === key) { this.last.count++; return this.later() }
    this.repeated()
    this.last = { key, count: 0 }
    this.waiting.push(`${clock(this.options.now())} ${level.toUpperCase().padEnd(5)} [${area}] ${line.replace(/\r?\n/g, '\n    ')}\n`)
    if (level === 'error') void this.flush()
    else this.later()
  }
  private repeated() {
    if (this.last?.count) this.waiting.push(`${clock(this.options.now())} …     上一条又出现 ${this.last.count} 次\n`)
    if (this.last) this.last.count = 0
  }
  private later() { this.timer ??= setTimeout(() => void this.flush(), 1000).unref() }
  private take() {
    clearTimeout(this.timer); this.timer = undefined
    this.repeated()
    const text = this.waiting.join('')
    this.waiting = []
    return text
  }
  private path() { const { day, part } = this.current!; return join(this.directory, day + (part ? '.' + part : '') + '.log') }

  /** A log that cannot be written must never disturb the application, nor write about itself. */
  flush() {
    const text = this.take()
    if (!text) return this.tail
    return this.tail = this.tail.then(async () => {
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 })
      const today = day(this.options.now())
      if (this.current?.day !== today) {
        const parts = (await this.files()).filter(file => file.day === today)
        const newest = parts.at(-1)
        this.current = { day: today, part: newest?.part ?? 0, bytes: newest?.bytes ?? 0 }
      }
      if (this.current.bytes && this.current.bytes + text.length > this.options.part) { this.current.part++; this.current.bytes = 0 }
      await fs.appendFile(this.path(), text, { mode: 0o600 })
      this.current.bytes += Buffer.byteLength(text)
    }).catch(() => {})
  }
  /** While the application ends there is no time to wait. */
  flushSync() {
    const text = this.take()
    if (!text) return
    try {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 })
      const today = day(this.options.now())
      if (this.current?.day !== today) this.current = { day: today, part: 0, bytes: 0 }
      appendFileSync(this.path(), text, { mode: 0o600 })
    } catch { /* See flush. */ }
  }

  /** Oldest first. */
  async files() {
    const found: { name: string; path: string; day: string; part: number; bytes: number }[] = []
    for (const name of await fs.readdir(this.directory).catch(() => [] as string[])) {
      const [, date, part] = NAME.exec(name) ?? []
      const path = join(this.directory, name), stat = date && await fs.stat(path).catch(() => undefined)
      if (stat) found.push({ name, path, day: date, part: Number(part ?? 0), bytes: stat.size })
    }
    return found.sort((a, b) => a.day.localeCompare(b.day) || a.part - b.part)
  }
  /** Deletes days that are too old, then the oldest files until the rest fits. Only files with a name of ours. */
  clean() {
    return this.tail = this.tail.then(async () => {
      const oldest = this.options.now(), today = day(oldest)
      oldest.setDate(oldest.getDate() - this.options.days + 1)
      const first = day(oldest), files = await this.files()
      let bytes = files.reduce((n, file) => n + file.bytes, 0)
      for (const [i, file] of files.entries()) {
        // The one being written stays.
        if (file.day === today && i === files.length - 1) break
        if (file.day >= first && bytes <= this.options.bytes) break
        await fs.unlink(file.path).catch(() => {})
        bytes -= file.bytes
      }
    }).catch(() => {})
  }
}
