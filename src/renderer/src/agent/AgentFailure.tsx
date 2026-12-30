import { useT } from '../preferences/i18n'
import { ChevronDown, CircleAlert, MessageSquarePlus, PenLine, RotateCcw, GitFork } from 'lucide-react'
import { useId, useState } from 'react'
import { codexWriterConflict, retryableMessage, unsupportedCodexModel, type AgentSession } from '@core/agent'
import { handover, requestTooLarge } from '@core/handover'
import { useAgent } from './store'

export function AgentFailure({ session, onRestore, detecting }: {
  session: AgentSession
  onRestore: () => void
  detecting: boolean
}) {
  const tr = useT()
  const retry = useAgent(s => s.retryTask)
  const sending = useAgent(s => s.sending)
  const occupied = codexWriterConflict(session)
  const model = unsupportedCodexModel(session)
  const large = requestTooLarge(session)
  const previous = retryableMessage(session)
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const error = session.error?.trim() ?? ''
  const showDetails = !!model || large || error.length > 26 || error.includes('\n')
  return <div className="agent-failure">
    <CircleAlert aria-hidden="true" />
    <div className="failure-content">
      <div role="alert">
        <strong>{occupied ? tr('这条会话正在其他窗口中使用') : model ? <>{tr('上次请求未能使用')} <bdi>{model}</bdi></> : tr(large ? '对话太大，发不出去了' : '任务未完成')}</strong>
        {occupied
          ? <p>{previous ? tr('消息还没发出。请先在 Codex 中关闭这条会话，再重试。副本保留历史，共用项目文件，后续消息各自独立。') : tr('请先核对已生成的文件。')}</p>
          : large
          ? <p>{tr('每条消息都会带上整段对话和里面的图片，现在超过了服务端的上限，再发也会一样。请在新对话中继续，写好的文件都还在。')}</p>
          : model
          ? !previous && <p>{tr('请先核对已生成的文件。')}</p>
          : <p>{expanded && showDetails ? null : <span>{error}</span>}{tr('已写入的文件会保留。')}</p>}
      </div>
      <div className="agent-recovery">
        {previous && occupied && <>
          <button type="button" className="retry-model" disabled={sending || detecting}
            onClick={() => void retry(session.id, previous.id, 'resume')}><RotateCcw />{tr('重试原会话')}</button>
          <button type="button" disabled={sending || detecting}
            onClick={() => void retry(session.id, previous.id, 'fork')}><GitFork />{tr('在副本中重试')}</button>
        </>}
        {previous && model && <button type="button" className="retry-model" disabled={sending || detecting}
          title={tr('重新检测 Codex CLI，用默认模型发送原要求和引用')}
          onClick={() => void retry(session.id, previous.id, 'defaultModel')}><RotateCcw />{sending ? tr('正在检测…') : tr('用默认模型重试')}</button>}
        {large && <button type="button" className="retry-model" disabled={sending} title={tr('新对话的输入框里会写好前面的要求和进度，看过再发送')}
          onClick={() => useAgent.getState().startFrom(session, handover(session, tr))}><MessageSquarePlus />{tr('在新对话中继续')}</button>}
        {session.messages.some(m => m.role === 'user') &&
          <button type="button" disabled={sending} onClick={onRestore} title={tr('将原要求和引用放回输入框')}><PenLine />{tr('重新编辑')}</button>}
        {showDetails && <button type="button" className="failure-toggle" aria-expanded={expanded} aria-controls={id}
          onClick={() => setExpanded(!expanded)}>{tr('错误详情')}<ChevronDown /></button>}
      </div>
      {showDetails && <div className="failure-detail" id={id} hidden={!expanded} tabIndex={0}>
        {error}
        {previous && model && <p>{tr('重试会重新检测 Codex CLI，用默认模型发送原要求和引用。')}</p>}
      </div>}
    </div>
  </div>
}
