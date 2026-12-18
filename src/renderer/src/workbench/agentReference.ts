import type { Entry } from '@core/types'
import { referenceEntries, referenceEntry } from '../agent/actions'
import { useAgent } from '../agent/store'
import { desktop } from '../sources/runtime'
import { toast } from '../ui/ops'

const eventName = 'canvas:agent-reference'
export function listenForReference(receive: (file: Entry) => void) {
  const handler = (event: Event) => {
    event.preventDefault()
    receive((event as CustomEvent<Entry>).detail)
  }
  window.addEventListener(eventName, handler)
  return () => window.removeEventListener(eventName, handler)
}

function unavailable(file: Entry) {
  if (desktop) return
  if (file.fileType !== 'image' || !/\.(png|webp|jpe?g)$/i.test(file.name)) return '当前对话支持引用 PNG、JPG 或 WebP 图片'
  if (file.name.includes('」')) return '请先移除文件名中的「」符号'
}

export function sendToConversation(file: Entry) {
  if (desktop) referenceEntry(file)
  else {
    const reason = unavailable(file)
    if (reason) {
      toast(reason)
      return
    }
    const event = new CustomEvent(eventName, { detail: file, cancelable: true })
    if (window.dispatchEvent(event)) {
      toast('当前会话暂时无法引用图片')
      return
    }
  }
  const agent = useAgent.getState()
  if (window.innerWidth <= 690) agent.setView('conversation')
  else if (agent.view === 'workspace') agent.setView('split')
}

let highlighted: HTMLElement | undefined

export function hoverConversation(file: Entry | null, event?: PointerEvent, selection?: Entry[]) {
  const target = file && event && document.querySelector<HTMLElement>('.wb[data-can-reference=true] .wb-conversation .agent-panel')
  const box = target && target.getBoundingClientRect()
  const inside = box && event && event.clientX >= box.left && event.clientX < box.right &&
    event.clientY >= box.top && event.clientY < box.bottom
  if (highlighted && (!inside || highlighted !== target || event?.type === 'pointerup')) {
    delete highlighted.dataset.dropFile
    highlighted = undefined
  }
  if (!inside || !file || !target || !event) return false
  const reason = selection && !desktop ? '当前对话每次支持引用一张图片' : unavailable(file)
  if (event.type === 'pointerup') {
    if (reason) toast(reason)
    else if (selection) referenceEntries(selection)
    else sendToConversation(file)
  } else {
    highlighted = target
    const message = reason ?? (selection ? '松开以引用 ' + selection.length + ' 项' : '松开以引用「' + file.name + '」')
    if (target.dataset.dropFile !== message) target.dataset.dropFile = message
  }
  return true
}
