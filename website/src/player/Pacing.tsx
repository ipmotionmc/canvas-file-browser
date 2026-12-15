import { useMemo, useState } from 'react'
import { withConversationPacing } from './conversationPacing'
import { Dialog } from '../Dialog'
import { Icon } from '../icons'
import { formatTime } from './format'
import type { Operation, TimeSegment } from '../../../src/core/operations'
import { presentationDuration, validateSegments } from '../../../src/core/operations'

export function Pacing({
  segments,
  operations,
  recommended,
  original,
  onOriginal,
  sourceDuration,
  onClose,
  onApply,
}: {
  segments: TimeSegment[]
  operations: Operation[]
  recommended: TimeSegment[]
  sourceDuration: number
  original: boolean
  onOriginal: () => void
  onClose: () => void
  onApply: (segments: TimeSegment[]) => void
}) {
  const [draft, setDraft] = useState(() => structuredClone(segments)),
    [error, setError] = useState('')
  const prepared = useMemo(() => {
    try {
      validateSegments(draft, sourceDuration)
      return withConversationPacing(operations, draft)
    } catch {
      return null
    }
  }, [operations, draft, sourceDuration])
  return (
    <Dialog title="演示节奏" className="pacing-modal" onClose={onClose}>
      <p>按录制顺序调整各段时长，自动留出对话阅读时间。选择原始时间可查看实际的消息与文件更新时间。</p>
      <div className="pacing-summary">
        <span>
          实际过程 <b>{formatTime(sourceDuration)}</b>
        </span>
        <Icon name="arrow" size={19} />
        <span>
          演示时长 <b>{formatTime(presentationDuration(prepared ?? draft))}</b>
        </span>
        <button onClick={() => setDraft(structuredClone(recommended))}>推荐节奏</button>
        <button onClick={onOriginal} disabled={original}>
          {original ? '已用原始时间' : '按原始时间播放'}
        </button>
      </div>
      <div className="pacing-rows">
        {draft.map((s, index) => (
          <label key={s.id}>
            <span>
              <i className={s.kind} />
              <b>{s.label}</b>
              <small>录制 {((s.to - s.from) / 1000).toFixed(1)} 秒</small>
            </span>
            <input
              aria-label={`${s.label}演示秒数`}
              type="number"
              min={s.kind === 'hold' ? 0.1 : 0}
              max={3600}
              step={0.1}
              value={Number((s.duration / 1000).toFixed(2))}
              onChange={(e) =>
                setDraft((current) =>
                  current.map((item, i) =>
                    i === index ? { ...item, duration: Number(e.target.value) * 1000 } : item
                  )
                )
              }
            />
            <em>秒</em>
          </label>
        ))}
      </div>
      {error && (
        <p className="setting-error" role="alert">
          {error}
        </p>
      )}
      <div className="pacing-footer">
        <small>导出回放包时保留演示节奏。</small>
        <button
          className="primary"
          onClick={() => {
            try {
              validateSegments(draft, sourceDuration)
              const next = prepared ?? draft
              validateSegments(next, sourceDuration)
              onApply(next)
            } catch (error) {
              setError(String(error))
            }
          }}
        >
          应用节奏 <Icon name="check" size={15} />
        </button>
      </div>
    </Dialog>
  )
}
