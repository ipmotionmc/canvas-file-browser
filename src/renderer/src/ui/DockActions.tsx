import type { MouseEvent } from 'react'
import { engine } from '../App'
import { useUi } from './store'
import { newFolder, newFile, toast } from './ops'
import { FILE_TEMPLATES } from '@core/fileTemplates'
import { taskFinished } from '@core/fileTask'
import { Icon } from './Icon'

/** File actions that used to sit in the top bar. They live in the tool dock (slot ③). */
export function DockFileActions({ onPick }: { onPick: () => void }) {
  const layoutEdit = useUi(s => s.layoutEdit)
  const root = useUi(s => s.root)
  const editing = useUi(s => s.pathEditing)
  const navigation = useUi(s => s.navigation)
  const renaming = useUi(s => s.renaming)
  const pathJumping = useUi(s => s.pathJumping)
  const fileBusy = useUi(s => s.fileBusy || !!s.fileTask && !taskFinished(s.fileTask))

  const dir = navigation.dir ?? root
  const path = dir?.path ?? ''
  const pathLocked = pathJumping || !!renaming
  const operationLocked = fileBusy || layoutEdit.busy || navigation.moving || pathLocked || editing !== null

  const create = async (event: MouseEvent<HTMLButtonElement>) => {
    if (!dir || operationLocked) return
    const rect = event.currentTarget.getBoundingClientRect(), active = engine, originalRoot = root
    try {
      const id = await window.desktop.popupMenu([
        { id: 'destination', label: `新建到「${dir.name}」`, enabled: false },
        { type: 'separator' },
        { id: 'folder', label: '文件夹', accelerator: 'Shift+CmdOrCtrl+N' },
        { type: 'separator' },
        ...FILE_TEMPLATES.map(template => ({ id: template.id, label: template.label,
          ...(template.id === 'text' ? { accelerator: 'CmdOrCtrl+N' } : {}) })),
      ], Math.round(rect.left), Math.round(rect.top - 8))
      if (engine !== active || useUi.getState().root !== originalRoot) return
      if (id === 'folder') await newFolder(dir)
      else {
        const template = FILE_TEMPLATES.find(template => template.id === id)
        if (template) await newFile(dir, template.id)
      }
    } catch { toast('无法打开新建菜单，请重试', { kind: 'bad' }) }
  }

  return <>
    <div className="drag-modes" role="group" aria-label="拖动方式">
      <button type="button" className={layoutEdit.active ? 'active' : ''} disabled={operationLocked} aria-pressed={layoutEdit.active} title="拖动节点调整画布位置，文件路径不变" onClick={() => void engine?.setLayoutMode(true)}>摆放</button>
      <button type="button" className={!layoutEdit.active ? 'active move-files' : ''} disabled={operationLocked} aria-pressed={!layoutEdit.active} title="拖进文件夹会移动磁盘里的文件" onClick={() => void engine?.setLayoutMode(false)}>移动文件</button>
    </div>
    <span className="toolbar-divider" />
    <button type="button" className="icon-btn" aria-label="新建文件或文件夹" aria-haspopup="menu" disabled={operationLocked} onClick={event => void create(event)} title={`新建文件或文件夹到「${path}」`}><Icon name="plus" size={17} /></button>
    <button type="button" className="icon-btn" aria-label="打开其他文件夹" disabled={pathJumping || !!renaming || fileBusy} title="选择其他文件夹，打开为新的文件地图" onClick={onPick}><Icon name="folder" size={16} /></button>
  </>
}
