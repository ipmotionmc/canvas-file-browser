import type { Locale } from '@core/preferences'
import { translate } from '../preferences/translate'
import type { Entry, FileClipboardState, MenuItem } from '@core/types'
import { FILE_TEMPLATES } from '@core/fileTemplates'
import { parentPath } from '@core/fileGroup'
import { canPublish } from '@core/works'

/** Only on a phone, where the photos are. */
export const uploadItem = { id: 'upload', label: '从手机上传' }
/** The three things a canvas is made of. Ids carry the kind after the colon. */
export const nodeItems = [{ id: 'add:image', label: '图片' }, { id: 'add:video', label: '视频' }, { id: 'add:audio', label: '音频' }]
export interface FileMenuContext { x: number; y: number; target: Entry | null; dir: Entry; isRoot: boolean; selection?: Entry[]; canMoveUp?: boolean; /** New items that plugins offer. */ creators?: { id: string; label: string }[] }

type Action = Exclude<MenuItem, { type: 'separator' }>
function groups(...sections: Action[][]): MenuItem[] {
  const result: MenuItem[] = []
  for (const section of sections) {
    if (!section.length) continue
    if (result.length) result.push({ type: 'separator' })
    result.push(...section)
  }
  return result
}

/** Match shortcuts against this menu's target, even when it's not the selection. */
export function fileMenuShortcut(items: MenuItem[], key: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>, mac: boolean): string | undefined {
  for (const item of items) {
    if ('type' in item || item.enabled === false) continue
    if (item.submenu) {
      const nested = fileMenuShortcut(item.submenu, key, mac)
      if (nested) return nested
    }
    if (!item.accelerator) continue
    const parts = item.accelerator.replace('CmdOrCtrl', mac ? 'Cmd' : 'Ctrl').split('+')
    if (parts.at(-1) === key.code.replace(/^Key/, '') && parts.includes('Cmd') === key.metaKey &&
      parts.includes('Ctrl') === key.ctrlKey && parts.includes('Alt') === key.altKey && parts.includes('Shift') === key.shiftKey) return item.id
  }
}

/** Double-clicking the canvas offers only what can be added there. */
export function addMenu(creators: { id: string; label: string }[] = [], phone = false): MenuItem[] {
  return groups(phone ? [uploadItem] : [], nodeItems, [
    { id: 'mkdir', label: '文件夹', accelerator: 'Shift+CmdOrCtrl+N' },
    { id: 'new-file', label: '文件', submenu: [...FILE_TEMPLATES.map(t => ({ id: 'new:' + t.id, label: t.label })), ...creators] },
  ])
}

/** What a recording or a video says, as text. */
export const transcriptItems = [
  { id: 'transcribe', label: '文字稿和字幕' },
  { id: 'transcribe-speakers', label: '文字稿和字幕，区分说话人' },
]
export const canTranscribe = (entry: Entry | null) => entry?.kind === 'file' && !entry.seed && !entry.plugin && (entry.fileType === 'audio' || entry.fileType === 'video')

/** Keep destination-specific commands together, including inside virtual groups. */
export function fileMenu(ctx: FileMenuContext, clipboard: FileClipboardState, canArrange: boolean, mac: boolean, desktop = true, locale: Locale = 'zh-CN', native = desktop): MenuItem[] {
  const { target, dir, isRoot } = ctx
  const selected = ctx.selection
  if (selected && selected.length > 1) {
    const parent = parentPath(selected[0].path)
    const same = selected.every(e => parentPath(e.path) === parent)
    return groups([
      { id: 'group', label: same ? translate(locale, '打组为新文件夹') + (locale === 'en' ? ' (' + selected.length + ')' : '（' + selected.length + ' ' + translate(locale, '项') + '）') : '请选择同一目录下的项目', enabled: same, accelerator: 'CmdOrCtrl+G' },
    ], canArrange && same ? [
      { id: 'align-left', label: '左对齐' }, { id: 'align-top', label: '顶部对齐' },
      { id: 'align-horizontal', label: '水平等距' }, { id: 'align-vertical', label: '垂直等距' },
    ] : [], [{ id: 'clear-selection', label: '取消多选' }])
  }
  const file = target?.kind === 'file'
  const editable = target && !isRoot
  const templates = [...FILE_TEMPLATES.map(t => ({
    id: 'new:' + t.id, label: t.label, ...(t.id === 'text' ? { accelerator: 'CmdOrCtrl+N' } : {}),
  })), ...ctx.creators ?? []]
  const mkdir = { id: 'mkdir', label: '新建文件夹', accelerator: 'Shift+CmdOrCtrl+N' }
  const agent = desktop ? [
    { id: 'agent-reference', label: file ? '引用到对话' : '引用文件夹到对话' },
    { id: 'agent-session', label: '在此新建会话' },
  ] : []
  const paste = { id: 'paste', label: !clipboard.count ? '粘贴' : (locale === 'zh-CN' && clipboard.mode === 'cut' ? '移动到' : translate(locale, clipboard.mode === 'cut' ? '移到' : '粘贴到')) + '「' + dir.name + '」', accelerator: 'CmdOrCtrl+V', enabled: clipboard.count > 0 }
  const tools = [
    { id: 'copy-path', label: '复制路径', accelerator: mac ? 'Alt+Cmd+C' : 'Ctrl+Shift+C' },
    { id: 'details', label: file ? '文件详情' : '文件夹详情' },
    { id: 'refresh', label: '刷新文件', accelerator: 'CmdOrCtrl+R' },
  ]
  const [open, reveal] = [
    { id: 'open', label: file ? '用默认应用打开' : (mac ? '在 Finder 中打开' : '在资源管理器中打开') },
    { id: 'reveal', label: mac ? '在 Finder 中显示' : '在资源管理器中显示' },
  ]
  const primary = native ? [file ? reveal : open] : []
  const external = native ? [file ? open : reveal] : []
  const layout = { id: 'layout', label: '画布布局', enabled: canArrange, submenu: [
    { id: 'arrange', label: '自动整理（仅调整坐标）' },
    { id: 'gallery', label: '排列为图片墙' },
    { id: 'compact', label: '收紧容器留白' },
  ] }
  return groups(
    file ? [{ id: 'preview', label: target?.plugin ? '打开' : '预览', accelerator: 'Space' }, ...(target?.plugin?.folder ? [{ id: 'plugin-plain', label: '作为普通文件夹浏览' }] : []), ...(!native ? [{ id: 'open', label: '下载文件' }] : [])] :
      [...(target ? [{ id: 'enter', label: '进入文件夹', accelerator: 'Enter' }, ...(target.plainFolder ? [{ id: 'plugin-show', label: '用插件显示' }] : [])] : []),
        ...nodeItems.map(item => ({ ...item, label: '添加' + item.label })), { id: 'new-file', label: '新建文件', submenu: templates }, mkdir],
    desktop && canTranscribe(target) ? [{ id: 'transcript', label: '语音转文字', submenu: transcriptItems }] : [],
    native && target && canPublish(target) ? [{ id: 'share', label: '分享链接' }] : [],
    [...primary, ...agent],
    [...(editable ? [
      ...(!file && ctx.canMoveUp ? [{ id: 'move-up', label: '移出到上一级' }] : []),
      { id: 'rename', label: '重命名', accelerator: 'F2' },
      { id: 'copy-files', label: '复制', accelerator: 'CmdOrCtrl+C' },
      { id: 'cut', label: '剪切', accelerator: 'CmdOrCtrl+X' },
    ] : []), paste],
    target ? [
      file ? { id: 'new-file', label: '在同级目录新建', submenu: groups([mkdir], templates) } : layout,
      { id: 'more', label: '更多操作', submenu: groups(external, tools) },
    ] : [layout, ...tools],
    editable ? [
      ...(!file ? [{ id: 'dissolve', label: '解散并移至上级', accelerator: 'Shift+CmdOrCtrl+G' }] : []),
      ...(native || !desktop ? [{ id: 'trash', label: mac ? '移到废纸篓' : '移到回收站', accelerator: mac ? 'Cmd+Backspace' : 'Delete' }] : []),
    ] : [],
  )
}
