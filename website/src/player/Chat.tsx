import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  File,
  Folder,
  Images,
  MessageSquare,
  Video,
} from 'lucide-react'
import {
  nodePath,
  presentationAt,
  type Operation,
  type TimeSegment,
  type ReplayState,
  type ReplayMessage,
} from '@core/operations'
import { jobActive } from '@core/media'
import type { AgentMessage } from '@core/agent'
import { AgentMarkdown } from '../../../src/renderer/src/agent/AgentMarkdown'
import { UserMessage } from '../../../src/renderer/src/agent/UserMessage'
import { ToolSteps } from '../../../src/renderer/src/agent/ToolSteps'
import { timeline } from '../../../src/renderer/src/agent/timeline'
import '../../../src/renderer/src/agent/conversation.css'
import '../../../src/renderer/src/agent/timeline.css'
import { useChatScrollFollow } from './useChatScrollFollow'
import { buildTypingTracks, typedMessage, messageIsVisible, type TypingCheckpoint } from './typewriter'

type Props = {
  state: ReplayState
  onOpen: (id: string, versionId?: string) => void
  onSeek: (time: number) => void
  waiting: boolean
  original: boolean
  operations: Operation[]
  segments: TimeSegment[]
  time: number
  playing: boolean
  typingFrom: TypingCheckpoint
}

// Adapt only observations that have already occurred. The desktop timeline owns
// tool grouping, media receipt deduplication and turn ordering in both clients.
function transcript(state: ReplayState) {
  const messages: AgentMessage[] = [
    ...state.messages.map((m) => ({ id: m.id, role: m.role, text: m.text, at: m.createdSequence ?? 0 })),
    ...state.tools.map((t) => ({
      id: t.id,
      role: 'tool' as const,
      title: t.title,
      text: t.detail,
      state: t.status,
      at: t.createdSequence ?? 0,
    })),
  ]
  messages.sort((a, b) => a.at - b.at)
  return {
    messages,
    references: new Map([...state.messages, ...state.tools].map((m) => [m.id, m])),
    files: new Map(
      Object.values(state.nodes)
        .filter((n) => !n.deleted && n.kind === 'file')
        .map((n) => [nodePath(state, n.id), n.id])
    ),
  }
}

export function Chat({
  state,
  onOpen,
  onSeek,
  waiting,
  original,
  operations,
  segments,
  time,
  playing,
  typingFrom,
}: Props) {
  const [reduce, setReduce] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const pref = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduce(pref.matches)
    pref.addEventListener('change', update)
    return () => pref.removeEventListener('change', update)
  }, [])
  const tracks = useMemo(
    () => (original || reduce ? null : buildTypingTracks(operations, segments)),
    [operations, segments, original, reduce]
  )
  const { messages, references, files } = useMemo(() => transcript(state), [state])
  const { scroll, content, following, resume, events } = useChatScrollFollow()
  const turns = useMemo(
    () =>
      operations
        .filter((op) => op.type === 'message.created' && op.data.role === 'user')
        .map((op) => ({ sequence: op.sequence, time: presentationAt(segments, op.at) })),
    [operations, segments]
  )
  // Some encoders close the file after the first response token, while
  // the host is still reconciling outputs for this turn.
  const completions = useMemo(() => {
    const result = new Map<string, number>()
    for (const op of operations) if (op.type === 'message.completed') result.set(op.data.id, op.sequence)
    return result
  }, [operations])
  const current = turns.findLastIndex((turn) => turn.sequence <= state.sequence)
  const jump = (index: number) => {
    resume()
    onSeek(turns[index].time)
  }
  let typing: { id: string; text: string } | undefined
  let count = messages.length
  if (tracks) {
    for (let i = 0; i < messages.length; i++) {
      const item = messages[i]
      if (item.role === 'tool') continue
      const m = references.get(item.id) as ReplayMessage
      if (!messageIsVisible(m, tracks, time, typingFrom)) {
        count = i
        break
      }
      // A submitted prompt is one fact. Reserve its reading time, but do
      // not simulate keystrokes inside an already sent, right-aligned bubble.
      if (item.role === 'user') continue
      const last = tracks.get(m.id)?.at(-1)?.times.at(-1)
      if (last !== undefined && time >= last) continue
      const typed = typedMessage(m, tracks, time, typingFrom)
      if (typed.typing) {
        typing = { id: m.id, text: typed.text }
        count = i + 1
        break
      }
    }
  }
  const rows = useMemo(() => timeline(messages.slice(0, count), '').displayRows, [messages, count])
  const session =
    state.sessions[references.get(messages[count - 1]?.id)?.sessionId ?? ''] ??
    Object.values(state.sessions)[0]
  // Bind Markdown to a recorded file version. No navigation to external URLs,
  // filesystem access or substitution of a later edit of the same document.
  function fileLink(messageId: string, label: string, target = label) {
    const path = target
      .replace(/^<|>$/g, '')
      .replace(/^\.\//, '')
      .replace(/:\d+(?::\d+)?$/, '')
    const id = files.get(path)
    const item = references.get(messageId)
    if (!id || !item) return null
    const version =
      item.referenceVersions?.[id] ??
      state.nodes[id].versionIds.findLast(
        (key) => state.versions[key].sequence <= (item.createdSequence ?? state.sequence)
      ) ??
      state.nodes[id].versionIds.find(
        (key) => state.versions[key].sequence <= (completions.get(messageId) ?? 0)
      )
    if (!version) return null
    return (
      <button className="file-link" title={path} onClick={() => onOpen(id, version)}>
        <File size={12} />
        {label}
      </button>
    )
  }
  const refs = (id: string, rendered?: Set<string>) => {
    const value = references.get(id)
    if (!value?.references.length) return null
    const available = value.references.filter((ref) => {
      const key = ref + ':' + (value.referenceVersions?.[ref] ?? '')
      if (rendered?.has(key)) return false
      rendered?.add(key)
      return true
    })
    if (!available.length) return null
    return (
      <div className="chat-references">
        {available.map((ref) => {
          const n = state.nodes[ref],
            Mark = n?.kind === 'directory' ? Folder : File
          return (
            <button
              key={ref}
              disabled={!n || n.deleted}
              onClick={() => onOpen(ref, value.referenceVersions?.[ref])}
            >
              <Mark size={13} />
              {n?.name ?? ref}
            </button>
          )
        })}
      </div>
    )
  }
  return (
    <aside className="chat-panel wb">
      <header>
        <MessageSquare size={16} />
        <strong>Agent 对话</strong>
        {turns.length > 1 && (
          <div className="chat-turns" aria-label="对话轮次" role="group">
            <button aria-label="上一轮对话" disabled={current <= 0} onClick={() => jump(current - 1)}>
              <ChevronLeft size={14} />
            </button>
            <span>
              {current + 1} / {turns.length}
            </span>
            <button
              aria-label="下一轮对话"
              disabled={current + 1 >= turns.length}
              onClick={() => jump(current + 1)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        )}
        {session && (
          <small data-status={session.status}>
            {session.provider} ·{' '}
            {{ idle: '待命', completed: '已完成', failed: '未完成', running: '进行中' }[session.status]}
          </small>
        )}
      </header>
      <div className="chat-scroll-region">
        <div
          className="chat-scroll agent-messages"
          ref={scroll}
          tabIndex={0}
          aria-label="Agent 对话内容"
          data-following={following}
          {...events}
        >
          <div className="chat-scroll-content" ref={content}>
            {!rows.length && (!playing || turns[0]?.time - time > 1500) && (
              <div className="chat-welcome">
                <MessageSquare size={26} />
                {turns[0]?.time > time && (!playing || turns[0].time - time > 1500) ? (
                  <button className="link" onClick={() => jump(0)}>
                    跳到第一条消息
                  </button>
                ) : (
                  '等待第一条消息'
                )}
              </div>
            )}
            {rows.map((row) => {
              if (row.kind === 'tools') {
                const shown = new Set<string>()
                return (
                  <div key={row.id}>
                    <ToolSteps tools={row.tools} />
                    {row.tools.map((t) =>
                      references.get(t.id)?.references.length ? (
                        <div key={t.id}>{refs(t.id, shown)}</div>
                      ) : null
                    )}
                  </div>
                )
              }
              if (row.kind === 'media')
                return (
                  <section key={row.id} className="result-files">
                    <header>
                      <strong>素材生成</strong>
                      <span>
                        {row.jobs.filter((j) => j.state === 'succeeded').length} / {row.jobs.length} 完成
                      </span>
                    </header>
                    {row.jobs.map((job) => {
                      const file = files.get(job.outputPath)
                      const Mark = job.kind === 'image' ? Images : Video
                      return (
                        <div className="result-row" key={job.jobId}>
                          <button
                            className="result-main"
                            disabled={!file}
                            onClick={() => file && onOpen(file)}
                          >
                            <span className="result-mark" data-kind={job.kind}>
                              {jobActive(job) ? <i className="spinner" /> : <Mark size={16} />}
                            </span>
                            <span className="result-label">
                              <strong>{job.outputPath}</strong>
                              <small>{job.error || job.phase}</small>
                            </span>
                          </button>
                        </div>
                      )
                    })}
                  </section>
                )
              const message = row.message
              const active = typing?.id === message.id
              const text = active ? typing!.text : message.text
              const body = (
                <div
                  data-message-id={message.id}
                  data-typed-text={message.role}
                  className={active && playing ? 'is-typing' : ''}
                >
                  {message.role === 'user' ? (
                    text
                  ) : (
                    <AgentMarkdown
                      text={text}
                      inlineFile={(label) => fileLink(message.id, label)}
                      fileLink={(label, url) => fileLink(message.id, label, url)}
                    />
                  )}
                </div>
              )
              return message.role === 'user' ? (
                <UserMessage key={row.id} references={refs(row.id)}>
                  {body}
                </UserMessage>
              ) : (
                <article key={row.id} className="chat-message">
                  {body}
                  {refs(row.id)}
                </article>
              )
            })}
            {waiting && rows.length > 0 && session?.status === 'running' && (
              <small className="work-status">{session.activity || '处理中'}</small>
            )}
          </div>
        </div>
        {!following && (
          <button className="chat-follow-latest" onClick={resume}>
            <ArrowDown size={14} />
            回到最新
          </button>
        )}
      </div>
    </aside>
  )
}
