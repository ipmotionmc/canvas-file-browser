import { host } from '../sources/runtime'
import type { AgentFileChange } from '@core/agent'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { jumpToPath, toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { draftKey, useAgent } from './store'

export function referenceEntry(entry: Entry, context?: string) {
  referenceEntries([entry], context)
}

export function referenceEntries(entries: Entry[], context?: string): boolean {
  if (!entries.length) return false
  const state = useAgent.getState(), session = state.sessions.find(s => s.id === state.activeId)
  const cwd = session?.cwd ?? state.pendingDirectory ?? useUi.getState().root?.path
  if (!cwd) { toast('请先打开一个工作目录'); return false }
  const draft = state.drafts[draftKey(state)]
  const text = context && draft?.text.endsWith(context) ? draft.text : [draft?.text, context].filter(Boolean).join('\n\n')
  if (context && text.length > 100000) { toast('所选内容过长，请减少行数'); return false }
  const error = state.reference(entries.map(({ path, name, kind }) => ({ path, name, kind })), cwd)
  if (error) { toast(error, { kind: 'bad' }); return false }
  if (context) state.draft(text)
  if (window.innerWidth <= 690) state.setView('conversation')
  else if (state.view === 'workspace') state.setView('split')
  toast(entries.length === 1 ? `已引用「${entries[0].name}」` : '已引用 ' + entries.length + ' 项')
  requestAnimationFrame(()=>document.getElementById('agent-prompt')?.focus())
  return true
}

// Preview and canvas navigation share the user's most recent file intent.
let fileRequest = 0
export async function viewAgentFile(change: AgentFileChange) {
  if (change.kind === 'deleted') { toast('该文件已删除，可以在目录中检查其他成果'); return }
  return locateCanvasFile(change.path, true)
}

export async function locateCanvasFile(path: string, review = false) {
  const request = ++fileRequest
  const state = useAgent.getState()
  if (state.view === 'conversation') state.setView('split')
  useUi.getState().set({preview:null, mode:'canvas'})
  engine?.closeReader()
  await engine?.refreshLoaded()
  if (request === fileRequest) await jumpToPath(path, { delivery: review })
}

/** Preview in a workspace tab without moving the canvas or switching projects. */
export async function previewAgentFile(path: string) {
  const request = ++fileRequest
  const { root, preview } = useUi.getState()
  const session = useAgent.getState().activeId
  try {
    const result = await host.resolve(path)
    const current = useUi.getState()
    if (request !== fileRequest || root !== current.root || preview !== current.preview || session !== useAgent.getState().activeId) return
    if (!result.inRoot) return toast('请先切换到原项目')
    if (result.exists && !result.hidden && result.entry && (result.entry.kind === 'file' || result.entry.plugin)) {
      if (useAgent.getState().view === 'conversation') useAgent.getState().setView('split')
      return current.open([result.entry], 0)
    }
  } catch { /* Missing and moved files share the same recovery. */ }
  if (request === fileRequest) toast('找不到文件，可能已移动或删除', {kind:'bad'})
}

// Stay within the active project even when a historical conversation points elsewhere.
export async function locateShot(paths: string[]) {
  const request = ++fileRequest
  const initial = useUi.getState(), canvas = engine, session = useAgent.getState().activeId
  if (!canvas || !initial.root || !paths.length) return
  const current = () => {
    const state = useUi.getState()
    return request === fileRequest && engine === canvas && state.root === initial.root &&
      state.selected?.path === initial.selected?.path && state.multiSelection === initial.multiSelection &&
      session === useAgent.getState().activeId && !state.pathJumping && !state.renaming &&
      !state.seedDraft && !state.fileBusy && !state.layoutEdit.busy
  }
  if (!current()) return toast('请先完成当前操作')
  try {
    for (const path of paths) {
      const result = await host.resolve(path)
      if (!current() || useUi.getState().preview !== initial.preview) return
      if (!result.inRoot) return toast('请先切换到原项目')
      if (!result.exists || result.hidden || result.entry?.kind !== 'file') continue
      const agent = useAgent.getState()
      if (agent.view === 'conversation') agent.setView('split')
      initial.set({ preview: null, mode: 'canvas', pathEditing: null })
      canvas.closeReader()
      const visible = () => {
        const state = useUi.getState()
        return current() && !state.preview && state.browser !== 'visible' && state.mode === 'canvas' &&
          useAgent.getState().view === 'split' && !canvas.suspended && !canvas.layoutEditor.interacting
      }
      // Allow React and the canvas ResizeObserver to settle after leaving a full-width preview.
      if (canvas.suspended || agent.view === 'conversation' || initial.preview || initial.mode !== 'canvas')
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      if (!visible()) return
      const companion = paths.find(p => p !== path && /\.(png|jpe?g|webp)$/i.test(p))
      const error = await canvas.reveal(result.path, { shot: { companion, current: visible } })
      if (error && visible()) toast(error, { kind:'bad' })
      return
    }
    toast('找不到镜头素材，可能已移动或删除', {kind:'bad'})
  } catch {
    if (current()) toast('无法定位镜头，请检查素材是否仍在原处', {kind:'bad'})
  }
}
