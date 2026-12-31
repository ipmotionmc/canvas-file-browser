import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import type { Readable } from 'node:stream'
import type { PluginStatus } from '@core/plugins'
import { endTree, KEEP } from './process'
import type { ActivePlugin } from './store'

/** The program works on projects anywhere, so it knows where the user's folders are. */
const HOMES = /^(HOME|USERPROFILE|APPDATA|LOCALAPPDATA)$/
const READY = /^BOHU_READY (\{.*\})\s*$/
export const serverTimes = {
  /** Until it says where it listens, and to put things away once it is told to end. */
  ready: 30_000, end: 5000,
  /** Without a page, for one that does not stay. */
  idle: 5 * 60_000,
  /** After the client started, for one that does. */
  begin: 5000,
  /** Waits between tries to bring it back. After the last one it stays down until somebody acts. */
  retry: [2000, 10_000, 30_000, 60_000], steady: 5 * 60_000,
}
export interface ServerAddress { port: number; token: string }
export interface ServerHooks {
  /** The program from the copy that was agreed to, and a folder it may write into. */
  prepare(plugin: ActivePlugin): Promise<{ program: string; data: string; locale: string; /** Its own, for what it keeps secret on the disk. */ key?: string }>
  /** How many pages it has right now. */
  pages(key: string): number
  /** Whether the user has projects this plugin shows. */
  uses(plugin: string): boolean
  note(key: string, kind: 'log' | 'start' | 'stop' | 'error', text: string): void
  changed(): void
}

/** What it prints, line by line. A line without an end is cut rather than kept. */
function lines(from: Readable, each: (line: string) => void) {
  let rest = ''
  from.setEncoding('utf8').on('data', (text: string) => {
    const parts = (rest + text).split(/\r?\n/)
    rest = parts.pop()!
    if (rest.length > 8192) { parts.push(rest); rest = '' }
    parts.forEach(each)
  }).on('end', () => { if (rest) each(rest) }).on('error', () => {})
}

/** The native program of one plugin: one process for all of its pages, projects and devices. */
export class PluginServer {
  private backend: PluginStatus['backend'] = 'off'
  private since?: number
  private error?: string
  private child?: ChildProcess
  /** Where it listens, or will in a moment. Not there while it does not run. */
  private address?: Promise<ServerAddress>
  /** The one before, until it is gone. It holds a database open. */
  private ending: Promise<unknown>
  /** Counts starts and stops, so that a start somebody took back does not go on. */
  private turn = 0
  private tries = 0
  private timer?: NodeJS.Timeout
  private idle?: NodeJS.Timeout
  /** Stopped by the user. Pages that go on asking do not bring it back. */
  private halted = false
  private closed = false
  constructor(public plugin: ActivePlugin, private hooks: ServerHooks, private times = serverTimes, before: Promise<unknown> = Promise.resolve()) { this.ending = before }

  get active() { return !!this.address || this.backend === 'waiting' }
  private get wanted() { return !!this.plugin.manifest.server!.keep || this.hooks.pages(this.plugin.key) > 0 }
  private set(backend: PluginStatus['backend'], error?: string) {
    this.backend = backend
    this.error = error
    this.since = Date.now()
    this.hooks.changed()
  }

  /** For a request of a page. It waits for a start, but not for the pauses between tries. */
  where(): Promise<ServerAddress> {
    return this.address?.catch((error: Error) => { throw Error('程序没有启动：' + error.message) }) ?? Promise.reject(Error(this.halted ? '程序已停止，可以在插件里重新启动' : this.backend === 'waiting' ? '程序意外退出，正在重新启动' : '程序没有运行' + (this.error ? '：' + this.error : '')))
  }
  /** A page was opened. */
  used() {
    clearTimeout(this.idle)
    if (!this.address) this.start()
  }
  /** A page was closed, or it may not stay any longer. */
  left() {
    clearTimeout(this.idle)
    if (!this.wanted && this.active) this.idle = setTimeout(() => { if (!this.wanted) void this.end() }, this.times.idle).unref()
  }
  /** Starts one that stays, unless somebody stopped it or it gave up. */
  begin() { if (this.backend === 'off' && !this.address && !this.halted && this.plugin.manifest.server!.keep) this.start() }
  /** Somebody asked for it, so it gets all of its tries again. */
  start() {
    this.tries = 0
    this.halted = false
    this.launch()
  }
  private launch() {
    clearTimeout(this.timer)
    if (this.closed || this.address) return
    const turn = ++this.turn, address = this.address = this.ending.then(() => this.run(turn))
    // Also handled here, since nobody may be asking.
    address.catch((error: Error) => { if (turn === this.turn) this.down(error.message, '没有启动') })
  }
  private async run(turn: number) {
    const { program, data, locale, key: secret } = await this.hooks.prepare(this.plugin)
    if (turn !== this.turn) throw Error('程序已停止')
    const { key } = this.plugin, token = randomBytes(32).toString('hex')
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => KEEP.test(name) || HOMES.test(name))), BOHU_SERVER: '1', BOHU_DATA: data, BOHU_TOKEN: token, BOHU_LOCALE: locale, ...(secret && { BOHU_KEY: secret }) }
    return new Promise<ServerAddress>((resolve, reject) => {
      // Its own group, so programs it started end with it. Its input stays open for as long as this process lives.
      const child = this.child = spawn(program, [], { cwd: data, env, stdio: 'pipe', windowsHide: true, detached: process.platform !== 'win32' })
      let ready = false, over = false, last = '', reason = ''
      const timer = setTimeout(() => { reason = `${Math.round(this.times.ready / 1000)} 秒内没有报告就绪（BOHU_READY）`; endTree(child) }, this.times.ready)
      const print = (line: string) => { if (line.trim()) { last = line.trim().slice(0, 300); this.hooks.note(key, 'log', line.slice(0, 1000)) } }
      child.stdin.on('error', () => {})
      lines(child.stderr, print)
      lines(child.stdout, (line) => {
        const said = !ready && READY.exec(line)
        if (!said) return print(line)
        let port: unknown
        try { port = JSON.parse(said[1]).port } catch { return print(line) }
        if (!Number.isInteger(port) || !(port as number > 0 && port as number < 65536) || turn !== this.turn) return print(line)
        ready = true
        clearTimeout(timer)
        this.hooks.note(key, 'start', '本机程序已启动')
        this.set('running')
        resolve({ port: port as number, token })
      })
      const gone = (why: string) => {
        if (over) return
        over = true
        clearTimeout(timer)
        if (process.platform !== 'win32' && child.pid) try { process.kill(-child.pid, 'SIGKILL') } catch { /* Nothing is left. */ }
        if (this.child === child) this.child = undefined
        const problem = reason || why + (last ? '，最后的输出：' + last : '')
        if (ready && turn !== this.turn) this.hooks.note(key, 'stop', '本机程序已停止')
        if (ready && turn === this.turn) this.down(problem); else reject(Error(problem))
      }
      child.once('error', (error: NodeJS.ErrnoException) => gone(error.code === 'EACCES' ? '系统不允许运行这个程序' : error.message))
      child.once('exit', (code, signal) => gone(signal ? '已退出，信号 ' + signal : '已退出，代码 ' + code))
    })
  }
  /** It ended by itself, or did not even start. */
  private down(problem: string, what = '意外退出') {
    this.address = undefined
    this.hooks.note(this.plugin.key, 'error', '本机程序' + what + '：' + problem)
    if (this.backend === 'running' && Date.now() - this.since! > this.times.steady) this.tries = 0
    const wait = this.wanted ? this.times.retry[this.tries++] : undefined
    if (wait === undefined) return this.set('failed', problem)
    this.set('waiting', problem)
    this.timer = setTimeout(() => { if (this.wanted) this.launch(); else this.set('failed', problem) }, wait).unref()
  }
  /** Until somebody starts it again or opens a page. */
  stop() { this.halted = true; return this.end() }
  private end() {
    clearTimeout(this.timer)
    clearTimeout(this.idle)
    const { child } = this, starting = this.address
    this.turn++
    this.address = undefined
    if (this.backend !== 'off') this.set('off')
    // One that was about to start gives up by itself, and one that failed is gone already.
    if (!child) return this.ending = Promise.all([this.ending, starting?.catch(() => {})])
    return this.ending = new Promise<void>((done) => {
      const force = setTimeout(() => { this.hooks.note(this.plugin.key, 'error', '本机程序没有按时退出，已强制结束'); endTree(child) }, this.times.end)
      const gone = () => { clearTimeout(force); done() }
      child.once('exit', gone).once('error', gone)
      child.stdin!.end()
    })
  }
  close() { this.closed = true; return this.end() }
  status(): PluginStatus { return { pages: this.hooks.pages(this.plugin.key), backend: this.backend, ...(this.since && { since: this.since }), ...(this.error && { error: this.error }) } }
}

const sameProgram = (a: ActivePlugin, b?: ActivePlugin) => !!b && a.digest === b.digest && a.dir === b.dir
/** Follows the list of enabled plugins, like the processes behind their own pages do. */
export class PluginServers {
  times = serverTimes
  private runs = new Map<string, PluginServer>()
  /** Those told to end, until they are gone. What takes their place waits, also when it comes only later. */
  private ending = new Map<string, Promise<unknown>>()
  private begun?: boolean
  private timer?: NodeJS.Timeout
  constructor(private hooks: ServerHooks) {}
  get(key: string) { return this.runs.get(key) }
  /** Once the client has started. What stays starts a little later, so the first moments belong to the window. */
  start() { this.timer = setTimeout(() => { this.begun = true; this.begin() }, this.times.begin).unref() }
  private begin() {
    if (!this.begun) return
    // One that shows projects waits until there is one. For the others nothing would say that they are used.
    for (const run of this.runs.values()) { const { id, manifest: { projects, app, views } } = run.plugin; if (projects ? this.hooks.uses(id) : app || views.length) run.begin() }
  }
  sync(active: ActivePlugin[]) {
    const now = new Map(active.filter((p) => p.manifest.server).map((p) => [p.key, p]))
    let over = 0
    for (const [key, run] of this.runs) {
      const next = now.get(key)
      if (sameProgram(run.plugin, next)) {
        // Only whether it stays may be different. That is no reason to interrupt anybody.
        run.plugin = next!
        run.left()
        continue
      }
      this.runs.delete(key)
      this.track(key, run)
      over++
    }
    for (const [key, plugin] of now) if (!this.runs.has(key)) {
      const run = new PluginServer(plugin, this.hooks, this.times, this.ending.get(key))
      this.runs.set(key, run)
      // Pages with unsaved work stay through an update and go on with the new one.
      if (this.hooks.pages(key)) run.start()
    }
    this.begin()
    if (over) this.hooks.changed()
  }
  private track(key: string, run: PluginServer) {
    // One that never got to start may itself be waiting for another.
    const end = Promise.all([this.ending.get(key), run.close().catch(() => {})]).finally(() => { if (this.ending.get(key) === end) this.ending.delete(key) })
    this.ending.set(key, end)
  }
  status() { return [...this.runs].map(([key, run]) => [key, run.status()] as const) }
  async settled() { await Promise.all(this.ending.values()) }
  async close() {
    clearTimeout(this.timer)
    for (const [key, run] of this.runs) this.track(key, run)
    this.runs.clear()
    await this.settled()
  }
}
