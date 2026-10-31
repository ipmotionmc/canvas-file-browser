import type { Entry, FileClipboardState, MenuItem } from '@core/types'
import { FILE_TEMPLATES } from '@core/fileTemplates'

export interface FileMenuContext { x: number; y: number; target: Entry | null; dir: Entry; isRoot: boolean }

/** Menu structure is shared by real folders and the virtual groups they contain. */
export function fileMenu(ctx: FileMenuContext, clipboard: FileClipboardState, canArrange: boolean, mac: boolean): MenuItem[] {
  const { target, dir, isRoot } = ctx
  const sep: MenuItem = { type: 'separator' }
  const items: MenuItem[] = []
  if (target) items.push(
    target.kind === 'file' ? { id: 'preview', label: '预览', accelerator: 'Space' } : { id: 'enter', label: '进入文件夹', accelerator: 'Enter' },
    { id: 'open', label: target.kind === 'file' ? '用默认应用打开' : (mac ? '在 Finder 中打开' : '在资源管理器中打开') },
    { id: 'reveal', label: mac ? '在 Finder 中显示' : '在资源管理器中显示' }, sep,
  )
  items.push({ id: 'agent-reference', label: target?.kind === 'file' ? '让 Agent 使用这个文件' : '让 Agent 使用这个文件夹' })
  items.push({ id: 'agent-session', label: '在此目录新建 Agent 会话' }, sep)
  items.push(
    { id: 'new-file', label: '新建文件', submenu: FILE_TEMPLATES.map(t => ({ id: `new:${t.id}`, label: t.label, ...(t.id === 'text' ? { accelerator: 'CmdOrCtrl+N' } : {}) })) },
    { id: 'mkdir', label: '新建文件夹', accelerator: 'Shift+CmdOrCtrl+N' },
    { id: 'paste', label: clipboard.mode === 'cut' ? `移动到「${dir.name}」` : `粘贴到「${dir.name}」`, accelerator: 'CmdOrCtrl+V', enabled: clipboard.count > 0 }, sep,
  )
  if (target && !isRoot) items.push(
    { id: 'copy-files', label: '复制', accelerator: 'CmdOrCtrl+C' },
    { id: 'cut', label: '剪切', accelerator: 'CmdOrCtrl+X' },
    { id: 'rename', label: '重命名…', accelerator: 'F2' },
  )
  items.push({ id: 'copy-path', label: '复制路径', accelerator: mac ? 'Alt+Cmd+C' : 'Ctrl+Shift+C' })
  if (target?.kind !== 'file') items.push(sep, {
    id: 'layout', label: '画布布局', enabled: canArrange, submenu: [
      { id: 'arrange', label: '自动整理（只调整坐标）' },
      { id: 'gallery', label: '排列为图片墙' },
      { id: 'compact', label: '收紧容器留白' },
    ],
  })
  items.push({ id: 'details', label: target?.kind === 'file' ? '查看文件详情' : '文件夹详情与布局…' })
  items.push({ id: 'refresh', label: '刷新文件', accelerator: 'CmdOrCtrl+R' })
  if (target && !isRoot) items.push(sep, { id: 'trash', label: mac ? '移到废纸篓' : '移到回收站', accelerator: mac ? 'Cmd+Backspace' : 'Delete' })
  return items
}
