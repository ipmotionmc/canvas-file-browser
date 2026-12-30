import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { SteerClosedError, type AgentReference } from '@core/agent'
import { claudeInput, type Shrink } from './imageInput'

// One input iterator per query. Closing drains accepted messages before EOF;
// the SDK keeps reading replies (including any coalesced or trailing turn).
export class ClaudeInbox {
  private pending: SDKUserMessage[] = []
  private wake?: () => void
  private closed = false
  constructor(private shrink?: Shrink) {}

  async push(sessionId: string, text: string, refs: AgentReference[], uuid: string) {
    const content = await claudeInput(text, refs, this.shrink)
    if (this.closed) throw new SteerClosedError('当前任务已结束')
    this.pending.push({
      type: 'user', session_id: sessionId, parent_tool_use_id: null,
      uuid: uuid as SDKUserMessage['uuid'], message: { role: 'user', content },
    })
    this.wake?.()
  }
  async *messages() {
    for (;;) {
      const message = this.pending.shift()
      if (message) yield message
      else if (this.closed) return
      else await new Promise<void>(resolve => { this.wake = resolve })
    }
  }
  close() {
    this.closed = true
    this.wake?.()
  }
}
