import { hiddenInProject } from '@core/folderVisibility'
import { usePreferences } from '../preferences/store'
import { useUi } from './store'
import { useT } from '../preferences/i18n'
import { host } from '../sources/runtime'
import { useEffect, useRef, useState } from 'react'
import type { Completion, Entry, Resolved } from '@core/types'
import { engine } from '../App'
import { fmtSize } from '../canvas/engine'

const TYPE_LABEL = { video: '视频', image: '图片', audio: '音频', code: '代码', text: '文本', doc: '文件', plugin: '插件内容' } as const
const parentOf = (p: string) => p.replace(/[/\\][^/\\]+[/\\]?$/, '') || '/'

interface Props {
  initial: string
  onClose: () => void
  onRoot: (r: Entry) => void
  /** go：在画布里跳转（素材库外的路径切换素材库）；root：选素材库 */
  mode?: 'go' | 'root'
  /** 常驻（空状态页里）：失焦和 Esc 不关闭 */
  inline?: boolean
  onBrowse?: () => void
}

/** 路径输入：实时校验 + 补全，回车跳转或设为素材库 */
export function PathBar({ initial, onClose, onRoot, mode = 'go', inline = false, onBrowse }: Props) {
  const tr = useT()
  const names = usePreferences(s => s.settings.hiddenFolders)
  const root = useUi(s => s.root?.path)
  const excluded = (r: Resolved) => mode === 'go' && r.inRoot && root && r.entry &&
    hiddenInProject(r.path, r.entry.kind, root, names)
  const hiddenMessage = tr('此路径被隐藏，可在设置的「文件夹显示」中调整')
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initial)
  const [res, setRes] = useState<Resolved | null>(null)
  const [comp, setComp] = useState<Completion | null>(null)
  const [active, setActive] = useState(-1)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)

  useEffect(() => { const el = inputRef.current!; el.focus(); el.select() }, [])
  useEffect(() => { setValue(initial) }, [initial])

  // 输入变化：去抖后校验 + 取补全（丢弃过期结果）
  useEffect(() => {
    setError('')
    const n = ++seq.current
    const t = setTimeout(async () => {
      const [r, c] = await Promise.all([host.resolve(value), host.complete(value)])
      if (n !== seq.current) return
      setRes(r); setComp(c); setActive(-1)
    }, 90)
    return () => clearTimeout(t)
  }, [value])

  const items = (comp?.items ?? []).filter(item => mode === 'root' || !item.dir || !names.includes(item.name.normalize('NFC')))
  // 只剩一个且和输入完全一致的候选就不显示了
  const exact = items.length === 1 && comp!.base + items[0].name === value.replace(/[/\\]$/, '')
  const showList = items.length > 0 && !exact && !busy

  const apply = (i: number) => {
    const it = items[i]
    if (!it) return
    setValue(comp!.base + it.name + (it.dir ? '/' : ''))
    inputRef.current?.focus()
  }

  const go = async () => {
    if (busy) return
    setBusy(true)
    try {
      const r = await host.resolve(value)
      if (!r.path) { setError(tr('请输入路径')); return }
      if (!r.exists) { setError(tr('路径不存在')); return }
      if (excluded(r)) { setError(hiddenMessage); return }
      if (r.hidden) { setError('这是隐藏项，画布里不显示'); return }
      let target = r.path
      if (!r.inRoot || mode === 'root') {
        // 素材库外：文件夹直接设为素材库；文件则把它所在的文件夹设为素材库
        const dir = r.entry!.kind === 'dir' ? r.path : parentOf(r.path)
        const root = await host.setRoot(dir)
        if (!root) { setError(tr('无法打开这个文件夹')); return }
        onRoot(root)
        if (r.entry!.kind === 'dir') { onClose(); return }
        target = r.path
      }
      const err = await engine?.reveal(target)
      if (err) setError(err)
      else onClose()
    } finally { setBusy(false) }
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); if (inline) setValue(''); else onClose() }
    else if (e.key === 'Enter') { e.preventDefault(); if (showList && active >= 0) apply(active); else go() }
    else if (e.key === 'Tab') { if (showList) { e.preventDefault(); apply(active >= 0 ? active : 0) } }
    else if (e.key === 'ArrowDown' && showList) { e.preventDefault(); setActive(a => (a + 1) % items.length) }
    else if (e.key === 'ArrowUp' && showList) { e.preventDefault(); setActive(a => (a <= 0 ? items.length - 1 : a - 1)) }
  }

  let status: { cls: string; text: string }
  if (error) status = { cls: 'bad', text: error }
  else if (busy) status = { cls: '', text: tr('跳转中…') }
  else if (!res || !res.path) status = { cls: '', text: mode === 'root' ? tr('输入文件夹路径，支持 ~/…，Tab 补全') : '可以输入绝对路径、~/…，或相对当前根目录的路径' }
  else if (!res.exists && items.length) status = { cls: '', text: `${items.length >= 30 ? '30+' : items.length} 个匹配 · Tab 补全` }
  else if (!res.exists) status = { cls: 'bad', text: tr('不存在') }
  else if (excluded(res)) status = { cls: 'bad', text: hiddenMessage }
  else if (res.hidden) status = { cls: 'bad', text: '隐藏项，画布里不显示' }
  else {
    const e = res.entry!
    const what = e.kind === 'dir' ? `文件夹 · ${e.childCount ?? 0} 项` : `${TYPE_LABEL[e.fileType ?? 'doc']} · ${fmtSize(e.size)}`
    const dirName = e.kind === 'dir' ? e.name : parentOf(res.path).split(/[/\\]/).pop()
    status = mode === 'root'
      ? { cls: 'ok', text: e.kind === 'dir' ? `${what} · 回车打开为新地图` : `${what} · 回车把「${dirName}」打开为新地图并定位到文件` }
      : res.inRoot
      ? { cls: 'ok', text: `${what} · 回车跳转` }
      : { cls: 'warn', text: `${what} · 不在当前地图内，回车将「${e.kind === 'dir' ? e.name : parentOf(res.path).split(/[/\\]/).pop()}」打开为新地图` }
  }

  return (
    <div className={'pathbar' + (inline ? ' inline' : '')} onBlur={e => { if (!inline && !e.currentTarget.contains(e.relatedTarget as Node)) onClose() }}>
      <div className={'pb-field ' + status.cls}>
        <input
          ref={inputRef} value={value} spellCheck={false} autoComplete="off"
          aria-label={tr('路径')} aria-autocomplete="list" aria-expanded={showList}
          onChange={e => setValue(e.target.value)} onKeyDown={onKey}
        />
        <button type="button" className="pb-go" onClick={go} disabled={busy}>{mode === 'root' ? tr('打开') : tr('跳转')}</button>
        {onBrowse && <button type="button" className="pb-go" onClick={onBrowse}>{tr('浏览…')}</button>}
      </div>
      <div className={'pb-status ' + status.cls} role="status">{status.text}</div>
      {showList && (
        <ul className="pb-list" role="listbox">
          {items.map((it, i) => (
            <li key={it.name} role="option" aria-selected={i === active} className={i === active ? 'active' : ''}
              onMouseDown={e => e.preventDefault()} onClick={() => apply(i)}>
              <span className={'pb-ico ' + (it.dir ? 'dir' : '')} />
              {it.name}{it.dir ? '/' : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
