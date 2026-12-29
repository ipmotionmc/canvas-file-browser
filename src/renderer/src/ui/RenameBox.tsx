import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FOLDER_HEADER_HEIGHT } from '../canvas/folderHeader'
import { nodeTitle } from '@core/seed'
import { useT } from '../preferences/i18n'
import { engine } from '../App'
import { useUi } from './store'
import { commitRename } from './ops'


/** 画布上原地改名：画布重绘时同步输入框位置 */
export function RenameBox({ directory = false }: { directory?: boolean }) {
  const inDirectory = useUi(s => s.mode !== 'canvas')
  const renaming = useUi(s => s.renaming)
  // 换一项就整个重建，初始值在第一次渲染就是名字，全选才生效
  return renaming && inDirectory === directory ? <Box directory={directory} key={renaming.path + (renaming.created ? '+' : '')} renaming={renaming} /> : null
}

function Box({ renaming, directory }: { directory: boolean; renaming: NonNullable<ReturnType<typeof useUi.getState>['renaming']> }) {
  const tr = useT()
  const set = useUi(s => s.set)
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // An unfinished node is renamed by the name on its card.
  const suffix = renaming.name.slice(nodeTitle(renaming.name).length)
  const [value, setValue] = useState(nodeTitle(renaming.name))
  const busy = useRef(false)

  // 选中名字（文件不选扩展名）
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    const dot = renaming.kind === 'file' && !suffix ? renaming.name.lastIndexOf('.') : -1
    el.setSelectionRange(0, dot > 0 ? dot : renaming.name.length)
  }, [renaming])

  // 跟随位置
  useEffect(() => {
    if (directory) return
    const tick = () => {
      const box = boxRef.current, r = engine?.rectOf(renaming.path)
      if (!box) return
      const innerWidth = box.parentElement!.clientWidth, innerHeight = box.parentElement!.clientHeight
      if (!r || r.x > innerWidth || r.y > innerHeight || r.x + r.w < 0 || r.y + r.h < 0) { box.style.visibility = 'hidden'; return }
      box.style.visibility = 'visible'
      const w = Math.max(180, Math.min(r.w - 12, 380))
      let x: number, y: number
      if (r.kind === 'file') { x = r.x + r.w / 2 - w / 2; y = r.labelY !== undefined ? r.labelY - 5 : r.y + r.h * 0.9 - 14 }
      else if (r.expanded) { x = Math.max(r.x, 0) + 8; y = r.y + FOLDER_HEADER_HEIGHT / 2 - 14 }   // 展开：标题栏
      else { x = r.x + 4; y = r.y + 3 }                                                     // 收起：左上角名字处
      box.style.transform = `translate(${Math.round(Math.max(8, Math.min(x, innerWidth - w - 8)))}px, ${Math.round(Math.max(4, Math.min(innerHeight - 38, y)))}px)`
      box.style.width = w + 'px'
    }
    tick()
    return engine?.subscribePaint(tick)
  }, [renaming, directory])

  const commit = async () => {
    if (busy.current) return
    busy.current = true
    try {
      if (await commitRename(renaming.path, value.trim() && value + suffix, renaming.created)) set({ renaming: null })
      else inputRef.current?.focus()
    } finally { busy.current = false }
  }

  return (
    <div className={directory ? 'directory-rename' : 'rename'} ref={boxRef}>
      {directory && <span>{tr('重命名')}</span>}
      <input
        ref={inputRef} value={value} spellCheck={false} aria-label={tr('新名字')}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => {
          e.stopPropagation()
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          if (e.key === 'Enter') { e.preventDefault(); void commit() }
          else if (e.key === 'Escape') { e.preventDefault(); set({ renaming: null }) }
        }}
        onBlur={() => { if (!busy.current) void commit() }}
      />
    </div>
  )
}
