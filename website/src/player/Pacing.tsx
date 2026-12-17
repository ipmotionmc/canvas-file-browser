import { directReplay, readGuidance } from './direction'
import { useMemo, useState } from 'react'
import { withConversationPacing } from './conversationPacing'
import { Dialog } from '../Dialog'
import { Icon } from '../icons'
import { formatTime } from './format'
import type { ReplayTimeline, TimeSegment } from '../../../src/core/operations'
import { presentationDuration, validateSegments } from '../../../src/core/operations'

export function Pacing({
  timeline,
  segments,
  recommended,
  original,
  onOriginal,
  onClose,
  onApply,
}: {
  timeline: ReplayTimeline
  segments: TimeSegment[]
  recommended: TimeSegment[]
  original: boolean
  onOriginal: () => void
  onClose: () => void
  onApply: (next: { edit: TimeSegment[]; paced: TimeSegment[] }) => void
}) {
  const { operations, sourceDuration } = timeline.bundle
  const [draft, setDraft] = useState(segments),
    [error, setError] = useState('')
  const [hint, setHint] = useState('')
  const guides = draft.filter(readGuidance)
  const hasMessages = useMemo(() => operations.some((op) => op.type === 'message.created'), [operations])
  function update(next: TimeSegment[], message = '') {
    setDraft(next)
    setHint(message)
    setError('')
  }
  function autoDirect() {
    try {
      const next = directReplay(timeline, draft, { auto: true })
      const count = next.filter(readGuidance).length - guides.length
      update(next, count ? '已添加 ' + count + ' 处对话特写' : '未找到新的明确引用，保留现有节奏')
    } catch {
      setError('无法添加特写，现有节奏已保留')
    }
  }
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
      <p>演示会为逐字输入和短暂的工具调用留出时间。切换到原始时间可查看实际执行节奏。</p>
      <div className="pacing-summary">
        <span>
          实际过程 <b>{formatTime(sourceDuration)}</b>
        </span>
        <Icon name="arrow" size={19} />
        <span>
          演示时长 <b>{formatTime(presentationDuration(prepared ?? draft))}</b>
        </span>
        {draft.some((s) => s.previewVersionId && !readGuidance(s)) && (
          <button onClick={() => update(draft.filter((s) => !s.previewVersionId))}>移除全部特写</button>
        )}
        <button onClick={() => update(recommended)}>推荐节奏</button>
        <button onClick={onOriginal} disabled={original}>
          {original ? '已用原始时间' : '按原始时间播放'}
        </button>
      </div>
      {(hasMessages || guides.length > 0) && (
        <div className="pacing-guides">
          <div>
            <b>对话特写{guides.length > 0 && ' · ' + guides.length}</b>
            <small role="status">{hint || '从已有对话匹配文件，仅影响演示节奏。'}</small>
          </div>
          {guides.length > 0 && (
            <button onClick={() => update(draft.filter((s) => !readGuidance(s)))}>移除对话特写</button>
          )}
          <button disabled={!prepared} onClick={autoDirect}>
            根据对话添加特写
          </button>
        </div>
      )}
      <div className="pacing-rows">
        {draft.map((s, index) => (
          <label key={s.id}>
            <span>
              <i className={s.kind} />
              <b>{s.label}</b>
              <small>
                {s.previewVersionId
                  ? readGuidance(s)
                    ? '对话特写'
                    : '作品特写'
                  : s.kind === 'hold'
                    ? '阅读停留'
                    : `录制 ${((s.to - s.from) / 1000).toFixed(1)} 秒`}
              </small>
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
              if (!prepared) throw Error('无法生成演示节奏')
              onApply({ edit: draft, paced: prepared })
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
