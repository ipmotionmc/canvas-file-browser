import { canReference, pathFrom } from '@core/seedSelection'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useT } from '../preferences/i18n'
import type { Seed, SeedRef } from '@core/seed'
import { kindLabel, referenceLabel, referenceName } from '@core/seed'
import { PromptEditor, type PromptHandle } from './PromptEditor'
import { ReferenceThumb } from './ReferencePreview'
import type { Entry } from '@core/types'
import { kindOf, referenceLimit, type Mode } from './generation'
import { assetRoot } from '../sources/runtime'
import { useEntries } from './Directory'

// Store plain relative paths so both entry points and external editors see the same text.
// The generator maps these paths to the attachment order before submitting.
export function SeedPrompt({
  editor,
  active,
  dir,
  root,
  attach,
  preview,
  images,
  mode,
  model,
  refs,
  value,
  change,
}: {
  editor: RefObject<PromptHandle | null>
  active?: string
  dir: string
  root: string
  attach: (ref: SeedRef, entry: Entry) => void
  preview: (path: string) => void
  images: Map<string, Entry>
  mode: Mode
  model: string
  refs: SeedRef[]
  value: string
  change: (text: string) => void
}) {
  const tr = useT()
  const accept = mode === 'frames' ? 'image' : kindOf(mode)
  const limit = referenceLimit(mode, model)
  const menu = useRef<HTMLDivElement>(null)
  const [cursor, move] = useState(-1)
  const [index, select] = useState(0)
  const query = cursor < 0 ? null : /@([^@\n「」]*)$/.exec(value.slice(0, cursor))
  const entries = useEntries(query ? dir : undefined)
  const matches: { ref: SeedRef; file?: Entry }[] = []
  if (query) {
    const text = query[1].toLowerCase()
    refs.forEach((ref, i) => {
      const label = referenceLabel(refs, i).replace(' ', '')
      if (ref.path.toLowerCase().includes(text) || label.includes(text) || label.replace('图片', '图') === text)
        matches.push({ ref })
    })
    if (refs.length < limit)
      for (const file of entries ?? []) {
        if (matches.length >= 15 && file.name.toLowerCase() !== text) continue
        if (!canReference(accept, file) || !file.name.toLowerCase().includes(text)) continue
        const path = pathFrom(assetRoot(root), file.path)
        if (!refs.some((r) => r.path === path))
          matches.push({ ref: { kind: file.fileType as Seed['kind'], path }, file })
      }
  }
  // A fully typed name takes precedence over partial path matches on Enter.
  const needle = query?.[1].toLowerCase()
  const exact = (r: SeedRef) => r.path.split('/').at(-1)!.toLowerCase() === needle
  if (needle) matches.sort((a, b) => Number(exact(b.ref)) - Number(exact(a.ref)))
  const choices = matches.map(m => m.ref)
  const current = Math.min(index, matches.length - 1)
  useEffect(() => {
    menu.current?.querySelectorAll('button')[current]?.scrollIntoView({ block: 'nearest' })
  }, [current, matches.length, query?.[1]])
  // The menu follows the @ in the top layer, so opening it never moves the text or the editor.
  useLayoutEffect(() => {
    const el = menu.current, caret = query && editor.current?.caret(query.index)
    if (!el || !caret) return
    if (!el.matches(':popover-open')) el.showPopover?.()
    const gap = 6, edge = 8, up = innerHeight - caret.bottom < el.offsetHeight + gap + edge && caret.top > innerHeight - caret.bottom
    el.style.left = Math.round(Math.max(edge, Math.min(caret.left, innerWidth - el.offsetWidth - edge))) + 'px'
    el.style.top = Math.round(up ? caret.top - gap - el.offsetHeight : caret.bottom + gap) + 'px'
  })
  const insert = ({ ref, file }: (typeof matches)[number]) => {
    if (!query) return
    if (!editor.current?.insert(ref, query.index)) return
    if (file) attach(ref, file)
    move(-1)
  }
  return (
    <div className="seed-prompt">
      <PromptEditor
        ref={editor}
        refs={refs}
        images={images}
        value={value}
        change={change}
        preview={preview}
        active={active}
        cursor={(n) => {
          move(n)
          select(0)
        }}
        hint={
          { image: '描述画面、构图与光线', video: '描述镜头运动、节奏与声音', frames: '描述画面怎样从首帧变化到尾帧',
            audio: '描述音乐、音效和台词，可写明时长或 [0s:5s] 这样的时间点' }[mode] + '，输入 @文件名 或拖入素材…'
        }
        onKey={(e) => {
          if (!matches.length || e.metaKey || e.ctrlKey) return false
          if (e.key === 'Enter' || e.key === 'Tab') insert(matches[current])
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            const i = (current + (e.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length
            select(i)
          } else return false
          return true
        }}
      />
      {!!matches.length && (
        <div ref={menu} popover="manual" className="seed-mentions" role="group" aria-label={tr('引用素材')}>
          {matches.map(({ ref: r, file }, i) => (
            <button
              type="button"
              key={r.path}
              aria-pressed={current === i}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => { if (current !== i) select(i) }}
              onClick={() => insert(matches[i])}
            >
              <i><ReferenceThumb item={r} known={file ?? images.get(r.path)} /></i>
              <span title={r.path}>{referenceName(choices, i)}</span>
              <small>{file ? tr(kindLabel[r.kind]) : tr('已添加')}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
