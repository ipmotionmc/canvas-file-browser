import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'
import { agentBusy, type AgentSession } from '@core/agent'

/** One atomic write queue prevents a late streaming save overwriting a completed turn. */
export class AgentRepository {
  private writes = Promise.resolve()
  constructor(private file: string) {}
  async load(): Promise<AgentSession[]> {
    let data
    try { data = JSON.parse(await fs.readFile(this.file, 'utf8')) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw new Error('会话记录读取失败，已保留原文件。请检查 agent-sessions.json。') }
    if (data.version !== 1 || !Array.isArray(data.sessions)) throw new Error('会话记录格式不支持，已保留原文件。')
    return data.sessions.map((session: AgentSession) => {
      if (!session.id || !session.cwd || !['codex', 'claude'].includes(session.provider) || !Array.isArray(session.messages)) throw new Error('会话记录不完整，已保留原文件。')
      for (const message of session.messages) {
        if ((message.browserStep || message.assemblyStep) && message.state === 'running') {
          message.state = 'failed'
          message.text = message.assemblyStep ? '上次合成已中断' : '上次采集已中断'
        }
      }
      return { ...session, requests: [], ...(agentBusy(session.status) ? { status: 'stopped' as const, activity: '上次任务已中断，可继续发送要求' } : {}) }
    })
  }
  save(sessions: AgentSession[]): Promise<void> {
    const content = JSON.stringify({ version: 1, sessions: sessions.map(session => ({ ...session, requests: [] })) })
    const write = this.writes.catch(() => {}).then(async () => {
      await fs.mkdir(dirname(this.file), { recursive: true })
      const temporary = this.file + '.tmp'
      await fs.writeFile(temporary, content, { mode: 0o600 })
      await fs.rename(temporary, this.file)
    })
    this.writes = write
    return write
  }
  async flush() { await this.writes }
}
