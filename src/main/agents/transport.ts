import spawn from 'cross-spawn'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

/** Each NDJSON document may span chunks, including in the middle of a UTF-8 character. */
export class JsonLines {
  private decoder = new StringDecoder('utf8')
  private buffer = ''
  constructor(private onLine: (line: unknown) => void, private maxBytes = 8 * 1024 * 1024) {}
  push(chunk: Buffer) {
    this.buffer += this.decoder.write(chunk)
    let index: number
    while ((index = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      if (Buffer.byteLength(line) > this.maxBytes) throw new Error('Agent 返回的数据过大')
      if (line) this.onLine(JSON.parse(line))
    }
    if (Buffer.byteLength(this.buffer) > this.maxBytes) throw new Error('Agent 返回的数据过大')
  }
}

export class StdioRpc {
  readonly process: ChildProcessWithoutNullStreams
  private nextId = 1
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()
  private stderr = ''
  private closed = false
  onMessage: (message: any) => void = () => {}
  onFailure: (error: Error) => void = () => {}
  constructor(executable: string, args: string[], env: NodeJS.ProcessEnv, cwd: string) {
    this.process = spawn(executable, args, { env, cwd, stdio: 'pipe', detached: process.platform !== 'win32', windowsHide: true }) as ChildProcessWithoutNullStreams
    const parser = new JsonLines(message => {
      const data = message as any
      const pending = this.pending.get(data.id)
      if (!data.method && pending) {
        clearTimeout(pending.timer); this.pending.delete(data.id)
        if (data.error) pending.reject(new Error(data.error.message ?? JSON.stringify(data.error)))
        else pending.resolve(data.result)
      } else this.onMessage(data)
    })
    this.process.stdout.on('data', chunk => { try { parser.push(chunk) } catch (error) { this.fail(error as Error); this.close() } })
    this.process.stderr.on('data', chunk => { this.stderr = (this.stderr + String(chunk)).slice(-6000) })
    this.process.on('error', error => this.fail(error))
    this.process.stdin.on('error', error => { if (!this.closed) this.fail(error) })
    this.process.on('exit', (code, signal) => { if (!this.closed) this.fail(new Error(`Agent 进程退出 (${code ?? signal})${this.stderr ? '\n' + this.stderr : ''}`)); this.closed = true })
  }
  send(message: unknown) {
    if (this.closed || !this.process.stdin.writable) throw new Error('Agent 连接已关闭')
    this.process.stdin.write(JSON.stringify(message) + '\n')
  }
  call(method: string, params: unknown, timeout = 45000): Promise<any> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Agent 响应超时：${method}`)) }, timeout)
      this.pending.set(id, { resolve, reject, timer })
      try { this.send({ id, method, params }) } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error) }
    })
  }
  private fail(error: Error) {
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error) }
    this.pending.clear()
    if (!this.closed) this.onFailure(error)
  }
  close() {
    if (this.closed) return
    this.closed = true
    this.fail(new Error('Agent 连接已关闭'))
    this.process.stdin.end()
    try { if (this.process.pid && process.platform !== 'win32') process.kill(-this.process.pid, 'SIGTERM'); else this.process.kill('SIGTERM') } catch { /* Already exited. */ }
    const child = this.process
    const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL') } catch { /* Already exited. */ } } }, 2000)
    timer.unref()
  }
}
