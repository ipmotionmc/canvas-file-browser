import type { AgentSink } from '@core/agent'

/** Stream block indices include thinking; the final SDK message may omit it. */
export class ClaudeTextMessages {
  private current = ''
  private serial = 0
  private blocks = new Map<string, Map<number, string>>()
  constructor(private emit: AgentSink['message']) {}
  stream(event: any) {
    if (event.type === 'message_start') this.current = event.message?.id ?? `stream-${++this.serial}`
    if (event.type !== 'content_block_delta' || event.delta?.type !== 'text_delta') return
    let indices = this.blocks.get(this.current)
    if (!indices) { indices = new Map(); this.blocks.set(this.current, indices) }
    let key = indices.get(event.index)
    if (!key) { key = `${this.current}:text-${indices.size}`; indices.set(event.index, key) }
    this.emit(key, event.delta.text, true)
  }
  complete(message: any) {
    const keys = [...this.blocks.get(message.id)?.values() ?? []]
    let ordinal = 0
    for (const block of message.content ?? []) if (block.type === 'text') {
      this.emit(keys[ordinal] ?? `${message.id}:text-${ordinal}`, block.text)
      ordinal++
    }
  }
}
