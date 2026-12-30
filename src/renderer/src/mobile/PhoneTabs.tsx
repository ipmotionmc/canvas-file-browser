import { Ellipsis, Folder, MessageSquare, Shapes } from 'lucide-react'
import { agentBusy } from '@core/agent'
import { useAgent } from '../agent/store'
import { useT } from '../preferences/i18n'

export type PhoneTab = 'chats' | 'canvas' | 'files' | 'more'
const tabs = [['chats', MessageSquare, '对话'], ['canvas', Shapes, '画布'], ['files', Folder, '文件'], ['more', Ellipsis, '更多']] as const

export function PhoneTabs({ tab, go }: { tab: PhoneTab; go: (tab: PhoneTab) => void }) {
  const tr = useT()
  const state = useAgent(s => s.sessions.some(x => !x.plugin && x.status === 'waiting') ? 'waiting' : s.sessions.some(x => !x.plugin && agentBusy(x.status)) ? 'busy' : undefined)
  return <nav className="phone-tabs" aria-label={tr('主要页面')}>{tabs.map(([id, Mark, label]) =>
    <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} data-tab={id} data-state={id === 'chats' ? state : undefined} onClick={() => go(id)}>
      <span className="phone-tab-mark"><Mark /></span><span>{tr(label)}</span>
    </button>)}</nav>
}
