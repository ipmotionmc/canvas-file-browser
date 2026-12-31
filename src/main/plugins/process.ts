import { fork, spawn, type ChildProcess } from 'node:child_process'
import type { PluginPermission } from '@core/plugins'

export interface ProcessOptions {
  runner: string
  dir: string
  main: string
  data: string
  target: string
  /** Not there for a page of its own, which belongs to no project. */
  project?: string
  permissions: PluginPermission[]
  /** It may look at the opened file and not change it. */
  readonly?: boolean
  /** Started once more to see whether it runs, with nothing in its folders. */
  trial?: boolean
  /** Paths of FFmpeg and similar, only for plugins that may run programs. */
  tools?: Record<string, string>
  onEvent(name: string, value: unknown): void
  onNotify?(title: string, text: string): void
  /** Each line it prints, and each error. */
  onLog?(line: string): void
  /** It runs, or it does not any more. With a problem when nobody asked it to end. */
  onState?(running: boolean, problem?: string): void
  /** 0 keeps it running. */
  idleMs?: number
  startMs?: number
}
/** What a program of a plugin may know of this one's environment. Keys and tokens are not among it. */
export const KEEP = /^(PATH|LANG|LC_ALL|TZ|TMPDIR|TEMP|TMP|SystemRoot|SYSTEMROOT|windir|ComSpec|PATHEXT)$/
/** Ends a program with everything it started. */
export function endTree(child: ChildProcess, signal: NodeJS.Signals = 'SIGKILL') {
  if (child.pid === undefined || child.exitCode !== null) return
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill())
  else try { process.kill(-child.pid, signal) } catch { child.kill(signal) }
}

/**
 * One plugin's logic for one opened file or folder. It starts with the first call, stops when idle and may
 * crash without touching anything else. Node's permission model limits its files; the plugin cannot lift that.
 */
export class PluginProcess {
  private child?: ChildProcess
  private starting?: Promise<ChildProcess>
  private calls = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  private next = 0
  private idle?: NodeJS.Timeout
  private crashes: number[] = []
  private closed = false
  readonly log: string[] = []
  constructor(private options: ProcessOptions) {}
  get running() { return !!this.child }
  get pid() { return this.child?.pid }

  private write(text: string) {
    for (const line of text.split('\n')) if (line.trim()) { this.log.push(line.slice(0, 1000)); this.options.onLog?.(line.slice(0, 1000)) }
    this.log.splice(0, Math.max(0, this.log.length - 200))
  }
  private flags() {
    const { runner, dir, data, target, project, permissions } = this.options
    const both = (path: string) => [path, path + (process.platform === 'win32' ? '\\*' : '/*')]
    const read = [runner, ...both(dir), ...both(data), ...both(target)], write = [...both(data), ...(this.options.readonly ? [] : both(target))]
    if (project && (permissions.includes('project:read') || permissions.includes('project:write'))) read.push(...both(project))
    if (project && permissions.includes('project:write')) write.push(...both(project))
    return ['--permission', ...read.map((p) => '--allow-fs-read=' + p), ...write.map((p) => '--allow-fs-write=' + p),
      ...(permissions.includes('process') ? ['--allow-child-process'] : []), '--max-old-space-size=512', '--disable-warning=SecurityWarning', '--disable-warning=ExperimentalWarning']
  }
  /** @param again the caller has its own patience and decides when to stop trying */
  private start(again = false) {
    return this.starting ??= new Promise<ChildProcess>((resolve, reject) => {
      const recent = this.crashes = this.crashes.filter((at) => Date.now() - at < 60_000)
      if (!again && recent.length >= 3) throw Error('插件后台连续崩溃，已暂停启动。修正后重新打开标签，或稍后再试')
      const { runner, dir, main, data, target, project, permissions, tools } = this.options
      const env: NodeJS.ProcessEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => KEEP.test(name))), ELECTRON_RUN_AS_NODE: '1', ...(permissions.includes('process') && tools) }
      const shared = permissions.some((p) => p.startsWith('project:')) ? project : undefined
      const child = fork(runner, [JSON.stringify({ main, context: { target, files: target, data, project: shared, trial: !!this.options.trial } })], {
        cwd: dir, env, execPath: process.execPath, execArgv: this.flags(), stdio: ['ignore', 'pipe', 'pipe', 'ipc'], serialization: 'json',
        // Its own group, so programs it started stop with it.
        detached: process.platform !== 'win32',
      })
      let fatal = '', ready = false
      const timer = setTimeout(() => { fatal ||= '插件后台启动超时'; this.kill(child) }, this.options.startMs ?? 10_000)
      child.stdout!.setEncoding('utf8').on('data', (text) => this.write(text))
      child.stderr!.setEncoding('utf8').on('data', (text) => this.write(text))
      child.on('message', (message: any) => {
        if (message.ready) { ready = true; clearTimeout(timer); this.child = child; this.options.onState?.(true); resolve(child) }
        else if (message.fatal) { fatal = message.fatal; this.write(message.fatal) }
        else if (Array.isArray(message.notify)) this.options.onNotify?.(String(message.notify[0]), String(message.notify[1] ?? ''))
        else if (message.event !== undefined) this.options.onEvent(String(message.event), message.value)
        else {
          const call = this.calls.get(message.id)
          this.calls.delete(message.id)
          if (message.error === undefined) call?.resolve(message.value); else call?.reject(Error(message.error))
          this.rest()
        }
      })
      const gone = (reason: string) => {
        clearTimeout(timer)
        // Programs it started share its group and may still be running.
        if (process.platform !== 'win32' && child.pid) try { process.kill(-child.pid, 'SIGKILL') } catch { /* Nothing is left. */ }
        if (this.child === child) this.child = undefined
        this.starting = undefined
        const wanted = this.closed || this.stopping === child
        if (!wanted) this.crashes.push(Date.now())
        // What did not even start is told to whoever asked for it, and here for a process that nobody asked for.
        if (ready || !wanted) this.options.onState?.(false, wanted ? undefined : fatal.split('\n')[0] || reason)
        const error = Error(wanted ? '插件已关闭' : '插件后台已退出：' + (fatal.split('\n')[0] || reason))
        if (!ready) reject(error)
        for (const call of this.calls.values()) call.reject(error)
        this.calls.clear()
      }
      child.once('error', (error) => gone(error.message))
      child.once('exit', (code, signal) => gone(signal ? '信号 ' + signal : '代码 ' + code))
    }).catch((error) => { this.starting = undefined; throw error })
  }
  private stopping?: ChildProcess
  private rest() {
    clearTimeout(this.idle)
    if (!this.calls.size && this.options.idleMs !== 0) this.idle = setTimeout(() => this.stop(), this.options.idleMs ?? 60_000).unref()
  }
  /** Runs it without asking anything. */
  async launch(again = false) {
    if (this.closed) throw Error('插件已关闭')
    await this.start(again)
  }
  async call(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.closed) throw Error('插件已关闭')
    clearTimeout(this.idle)
    const child = await this.start()
    if (signal?.aborted) { this.rest(); throw Error('已取消') }
    const id = ++this.next
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject })
      signal?.addEventListener('abort', () => { if (child.connected) child.send({ cancel: id }) }, { once: true })
      child.send({ id, method, params: params ?? null }, (error) => { if (error) { this.calls.delete(id); reject(error) } })
    })
  }
  private kill(child: ChildProcess) {
    // Windows knows no signal that a process could answer, so it is told, and ended only when it does not leave.
    if (process.platform === 'win32') {
      if (child.connected) child.send({ stop: true }, () => {})
      return void setTimeout(() => endTree(child), 1000).unref()
    }
    endTree(child, 'SIGTERM')
    setTimeout(() => endTree(child), 2000).unref()
  }
  stop() {
    clearTimeout(this.idle)
    const child = this.child
    if (!child) return Promise.resolve()
    this.stopping = child
    const done = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    this.kill(child)
    return done
  }
  async close() {
    this.closed = true
    await this.starting?.catch(() => {})
    await this.stop()
  }
}
