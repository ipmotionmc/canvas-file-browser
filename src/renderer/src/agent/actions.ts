import { settleComposer } from '../workbench/mediaNode'
import { leaveLists, usePages } from '../mobile/pages'
import { host, native } from '../sources/runtime'
import { mention, type AgentFileChange, type AgentReference } from '@core/agent'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { jumpToPath, toast } from '../ui/ops'
import { useUi } from '../ui/store'
import { draftKey, useAgent } from './store'

export function referenceEntry(entry: Entry, context?: string) {
  referenceEntries([entry], context)
}

const prompt = () => document.getElementById('agent-prompt') as HTMLTextAreaElement | null

/** Add files to the draft and mention each one in the text where the cursor is, so the message says which file is meant.
 * `range` is the text the mentions replace (an @ query); otherwise the current selection, or the end. */
export function mentionReferences(files: AgentReference[], cwd: string, range?: { from: number; to: number }): { caret: number } | { error: string } {
  const state = useAgent.getState()
  const error = state.reference(files, cwd)
  if (error) return { error }
  const draft = useAgent.getState().drafts[draftKey(useAgent.getState())] ?? { text: '', references: [] }
  const text = draft.text, input = prompt()
  const added = files.flatMap(file => draft.references.find(r => r.path === file.path) ?? [])
  // A file already mentioned is not mentioned twice, unless the user picked it for this spot.
  const labels = added.map(mention).filter(label => range || !text.includes(label))
  const at = range ?? (input && input.value === text ? { from: input.selectionStart, to: input.selectionEnd } : { from: text.length, to: text.length })
  if (!labels.length) return { caret: at.to }
  const before = text.slice(0, at.from), after = text.slice(at.to)
  const insert = (before && !/\s$/.test(before) ? ' ' : '') + labels.join(' ') + (after.startsWith(' ') ? '' : ' ')
  if (before.length + insert.length + after.length > 100000) return { error: '内容过长，请先精简草稿' }
  state.draft(before + insert + after)
  const caret = before.length + insert.length
  requestAnimationFrame(() => {
    const field = prompt()
    if (!field) return
    field.focus()
    field.setSelectionRange(caret, caret)
  })
  return { caret }
}

export function referenceEntries(entries: Entry[], context?: string): boolean {
  if (!entries.length) return false
  const state = useAgent.getState(), session = state.sessions.find(s => s.id === state.activeId)
  const cwd = session?.cwd ?? state.pendingDirectory ?? useUi.getState().root?.path
  if (!cwd) { toast('请先打开一个工作目录'); return false }
  const result = mentionReferences(entries.map(({ path, name, kind }) => ({ path, name, kind })), cwd)
  if ('error' in result) { toast(result.error, { kind: 'bad' }); return false }
  if (context) {
    const draft = useAgent.getState().drafts[draftKey(useAgent.getState())]
    const text = draft?.text.endsWith(context) ? draft.text : [draft?.text, context].filter(Boolean).join('\n\n')
    if (text.length > 100000) toast('所选内容过长，请减少行数')
    else state.draft(text)
  }
  if (window.innerWidth <= 690) state.setView('conversation')
  else if (state.view === 'workspace') state.setView('split')
  toast(entries.length === 1 ? `已引用「${entries[0].name}」` : '已引用 ' + entries.length + ' 项')
  requestAnimationFrame(()=>document.getElementById('agent-prompt')?.focus())
  return true
}

/** Put a finished review into the composer of the project's conversation: the video and its screenshots as mentions,
 * then the notes. The user reads it over and sends it. Returns false when nothing was put in.
 * `compose` gets the mention for each referenced path. */
export function reviewToAgent(entry: Entry, shots: string[], compose: (mentionOf: (path: string) => string) => string): boolean {
  const state = useAgent.getState(), session = state.sessions.find(s => s.id === state.activeId)
  const cwd = session?.cwd ?? state.pendingDirectory ?? useUi.getState().root?.path
  if (!cwd) { toast('请先打开一个工作目录'); return false }
  const files: AgentReference[] = [entry.path, ...shots].map(path => ({ path, name: path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1), kind: 'file' }))
  const error = state.reference(files, cwd)
  if (error) { toast(error, { kind: 'bad' }); return false }
  const draft = useAgent.getState().drafts[draftKey(useAgent.getState())]
  const references = draft?.references ?? []
  if (files.some(file => !references.some(r => r.path === file.path))) return false
  const before = draft?.text.trimEnd() ?? ''
  const text = (before ? before + '\n\n' : '') + compose(path => mention(references.find(r => r.path === path)!))
  if (text.length > 100000) { toast('内容过长，请先精简草稿', { kind: 'bad' }); return false }
  state.draft(text)
  if (window.innerWidth <= 690) state.setView('conversation')
  else if (state.view === 'workspace') state.setView('split')
  requestAnimationFrame(() => {
    const field = prompt()
    if (!field) return
    field.focus()
    field.setSelectionRange(text.length, text.length)
    field.scrollTop = field.scrollHeight
  })
  return true
}

// Preview and canvas navigation share the user's most recent file intent.
let fileRequest = 0
export async function viewAgentFile(change: AgentFileChange) {
  if (change.kind === 'deleted') { toast('该文件已删除，可以在目录中检查其他成果'); return }
  return locateCanvasFile(change.path, true)
}

/** Files of a plugin are on no canvas. Looking for one must not open its folder as the project. */
export function outsideProjects() {
  const { sessions, activeId } = useAgent.getState(), session = sessions.find(s => s.id === activeId)
  if (!session?.plugin || session.projectRoot === useUi.getState().root?.path) return false
  if (native) void window.desktop.agent.openDirectory({ project: session.cwd }).catch(() => {})
  else toast('插件的文件不在画布上', { kind: 'bad' })
  return true
}

export async function locateCanvasFile(path: string, review = false) {
  if (outsideProjects()) return
  const request = ++fileRequest
  const state = useAgent.getState()
  leaveLists()
  if (state.view === 'conversation') state.setView('split')
  useUi.getState().set({preview:null, mode:'canvas'})
  engine?.closeReader()
  await engine?.refreshLoaded()
  if (request === fileRequest) await jumpToPath(path, { delivery: review })
}

/** Preview in a workspace tab without moving the canvas or switching projects. */
export async function previewAgentFile(path: string) {
  if (outsideProjects()) return
  const request = ++fileRequest
  const { root, preview } = useUi.getState()
  const session = useAgent.getState().activeId
  try {
    const result = await host.resolve(path)
    const current = useUi.getState()
    if (request !== fileRequest || root !== current.root || preview !== current.preview || session !== useAgent.getState().activeId) return
    if (!result.inRoot) return toast('请先切换到原项目')
    if (result.exists && !result.hidden && result.entry?.kind === 'file') {
      if (useAgent.getState().view === 'conversation') {
        useAgent.getState().setView('split')
        // On a phone, closing the file goes straight back to the conversation.
        usePages.setState({ over: 'file' })
      }
      return current.open([result.entry], 0)
    }
  } catch { /* Missing and moved files share the same recovery. */ }
  if (request === fileRequest) toast('找不到文件，可能已移动或删除', {kind:'bad'})
}

// Stay within the active project even when a historical conversation points elsewhere.
export async function locateShot(paths: string[]) {
  const request = ++fileRequest
  if (!(await settleComposer())) return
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
