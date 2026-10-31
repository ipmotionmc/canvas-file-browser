import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { W0 } from '../canvas/layout'
import { engine } from '../App'
import { useUi } from './store'
import { commitRename } from './ops'

const HEAD_RATIO = 56 / W0   // 展开的文件夹标题栏高度 / 框宽

/** 画布上原地改名：输入框每帧跟着那一项在屏幕上的位置走 */
export function RenameBox() {
  const renaming = useUi(s => s.renaming)
  // 换一项就整个重建，初始值在第一次渲染就是名字，全选才生效
  return renaming ? <Box key={renaming.path + (renaming.created ? '+' : '')} renaming={renaming} /> : null
}

function Box({ renaming }: { renaming: NonNullable<ReturnType<typeof useUi.getState>['renaming']> }) {
  const set = useUi(s => s.set)
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(renaming.name)
  const busy = useRef(false)

  // 选中名字（文件不选扩展名）
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    const dot = renaming.kind === 'file' ? renaming.name.lastIndexOf('.') : -1
    el.setSelectionRange(0, dot > 0 ? dot : renaming.name.length)
  }, [renaming])

  // 跟随位置
  useEffect(() => {
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const box = boxRef.current, r = engine?.rectOf(renaming.path)
      if (!box) return
      if (!r || r.x > innerWidth || r.y > innerHeight || r.x + r.w < 0 || r.y + r.h < 0) { box.style.visibility = 'hidden'; return }
      box.style.visibility = 'visible'
      const w = Math.max(180, Math.min(r.w - 12, 380))
      let x: number, y: number
      if (r.kind === 'file') { x = r.x + r.w / 2 - w / 2; y = r.labelY !== undefined ? r.labelY - 5 : r.y + r.h * 0.9 - 14 }
      else if (r.expanded) { x = Math.max(r.x, 0) + 8; y = r.y + (r.w * HEAD_RATIO) / 2 - 14 }   // 展开：标题栏
      else { x = r.x + 4; y = r.y + 3 }                                                     // 收起：左上角名字处
      box.style.transform = `translate(${Math.round(Math.max(8, Math.min(x, innerWidth - w - 8)))}px, ${Math.round(Math.max(52, y))}px)`
      box.style.width = w + 'px'
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [renaming])

  const commit = async () => {
    if (busy.current) return
    busy.current = true
    try {
      if (await commitRename(renaming.path, value, renaming.created)) set({ renaming: null })
      else inputRef.current?.focus()
    } finally { busy.current = false }
  }

  return (
    <div className="rename" ref={boxRef}>
      <input
        ref={inputRef} value={value} spellCheck={false} aria-label="新名字"
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); void commit() }
          else if (e.key === 'Escape') { e.preventDefault(); set({ renaming: null }) }
          e.stopPropagation()
        }}
        onBlur={() => { if (!busy.current) void commit() }}
      />
    </div>
  )
}
