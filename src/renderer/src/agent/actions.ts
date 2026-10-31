import type { AgentFileChange, AgentSession } from '@core/agent'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { jumpToPath, toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { useAgent } from './store'

export function referenceEntry(entry: Entry) {
  const state = useAgent.getState(), session = state.sessions.find(s => s.id === state.activeId)
  const cwd = session?.cwd ?? state.pendingDirectory ?? useUi.getState().root?.path
  if (!cwd) { toast('请先打开一个工作目录'); return }
  const prefix = cwd.replace(/[/\\]+$/, '')
  if (entry.path !== cwd && !entry.path.startsWith(prefix + '/') && !entry.path.startsWith(prefix + '\\')) { toast('这个文件不在会话工作目录内。请新建会话选择它所在的目录。', { kind: 'bad' }); return }
  state.reference({ path: entry.path, name: entry.name, kind: entry.kind })
  toast(`已引用「${entry.name}」`)
  document.getElementById('agent-prompt')?.focus()
}

export async function selectAgentSession(session: AgentSession) {
  useAgent.getState().select(session.id)
  const root = useUi.getState().root
  if (!root || (root.path !== session.cwd && !session.cwd.startsWith(root.path.replace(/[/\\]+$/, '') + '/'))) {
    try {
      const entry = await window.desktop.setRoot(session.cwd)
      if (entry) { useUi.getState().set({ root: entry, preview: null }); engine?.setRoot(entry) }
      else toast('这个会话的工作目录已不存在', { kind: 'bad' })
    } catch { toast('无法打开会话工作目录', { kind: 'bad' }) }
  }
}

export async function viewAgentFile(change: AgentFileChange) {
  if (change.kind === 'deleted') { toast('该文件已删除，可以在目录中检查其他成果'); return }
  const state = useAgent.getState()
  if (state.view === 'conversation') state.setView('split')
  engine?.closeReader()
  engine?.beginDeliveryReview()
  await engine?.refreshLoaded()
  await jumpToPath(change.path)
  state.setReviewing(true)
}
