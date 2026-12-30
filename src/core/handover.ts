import type { AgentSendInput, AgentSession } from './agent'

/**
 * The server refused the request for its size. Every turn sends the whole conversation again, pictures included,
 * so once this happens the conversation cannot go on, and compacting it would send the same thing.
 */
export function requestTooLarge(session: Pick<AgentSession, 'status' | 'error'>) {
  return session.status === 'failed' &&
    /\b413\b[^\n]{0,40}(?:too large|request_too_large)|(?:payload|request entity|request body) too large|request_too_large|request too large \(max/i.test(session.error ?? '')
}

const clip = (text: string, most: number) => text.trim().length > most ? text.trim().slice(0, most).trimEnd() + '…' : text.trim()
/** "继续" and "下一步" say nothing to somebody who has not read the conversation. */
const telling = (text: string) => text.trim().length > 8

/** What a new conversation needs to know to go on with this one: words only, for the user to read before sending. */
export function handover(session: Pick<AgentSession, 'title' | 'messages'>, tr: (text: string) => string = text => text): Omit<AgentSendInput, 'sessionId'> {
  const asked = session.messages.filter(m => m.role === 'user' && m.text.trim())
  const last = asked.at(-1), first = asked.find(m => m !== last && telling(m.text))
  const later = asked.filter(m => m !== last && m !== first && telling(m.text)).map(m => m.text.trim())
  const recent = [...new Set(later.reverse())].filter(text => text !== last?.text.trim()).slice(0, 5).reverse()
  const answer = session.messages.filter(m => m.role === 'assistant' && m.text.trim()).at(-1)
  const part = (title: string, text?: string) => text && tr(title) + '\n' + text
  return {
    text: [
      tr('接着上一段对话「{title}」往下做，那段对话太大，发不出去了。').replace('{title}', () => session.title),
      part('最开始的要求：', first && clip(first.text, 800)),
      part('后来的要求：', recent.map(text => '- ' + clip(text, 300)).join('\n')),
      part('上次的回复：', answer && clip(answer.text, 2500)),
      tr('项目里的文件都还在。先看已经做好的，不要重做。'),
      part('现在要做：', last?.text.trim()),
    ].filter(Boolean).join('\n\n'),
    references: last?.references ?? [],
    skill: last?.skill,
  }
}
