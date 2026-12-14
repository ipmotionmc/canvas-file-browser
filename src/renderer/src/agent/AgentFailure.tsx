import { useT } from '../preferences/i18n'
import { ChevronDown, CircleAlert, PenLine, RotateCcw } from 'lucide-react'
import { useId, useState } from 'react'
import { retryableModelMessage, unsupportedCodexModel, type AgentSession } from '@core/agent'
import { useAgent } from './store'

export function AgentFailure({ session, onRestore, detecting }: {
  session: AgentSession
  onRestore: () => void
  detecting: boolean
}) {
  const tr = useT()
  const retry = useAgent(s => s.retryModel)
  const sending = useAgent(s => s.sending)
  const model = unsupportedCodexModel(session)
  const previous = retryableModelMessage(session)
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const error = session.error?.trim() ?? ''
  const showDetails = !!model || error.length > 26 || error.includes('\n')
  return <div className="agent-failure">
    <CircleAlert aria-hidden="true" />
    <div className="failure-content">
      <div role="alert">
        <strong>{model ? tr('模型不可用') : tr('任务未完成')}</strong>
        {model
          ? <p>{tr('当前 ChatGPT 账号不支持') + ' '}<bdi>{model}</bdi>。{!previous && '请先核对已生成的文件。'}</p>
          : <p>{expanded && showDetails ? null : <span>{error}</span>}{tr('已写入的文件会保留。')}</p>}
      </div>
      <div className="agent-recovery">
        {previous && <button type="button" className="retry-model" disabled={sending || detecting}
          title={tr('重新检测 Codex CLI，用默认模型发送原要求和引用')}
          onClick={() => void retry(session.id, previous.id)}><RotateCcw />{sending ? tr('正在检测…') : tr('用默认模型重试')}</button>}
        {session.messages.some(m => m.role === 'user') &&
          <button type="button" disabled={sending} onClick={onRestore} title={tr('将原要求和引用放回输入框')}><PenLine />{tr('重新编辑')}</button>}
        {showDetails && <button type="button" className="failure-toggle" aria-expanded={expanded} aria-controls={id}
          onClick={() => setExpanded(!expanded)}>{tr('错误详情')}<ChevronDown /></button>}
      </div>
      {showDetails && <div className="failure-detail" id={id} hidden={!expanded} tabIndex={0}>
        {error}
        {previous && <p>{tr('重试会重新检测 Codex CLI，用默认模型发送原要求和引用。')}</p>}
      </div>}
    </div>
  </div>
}
