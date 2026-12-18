import { useT } from '../preferences/i18n'
import { useState } from 'react'
import { ArrowUp, Check, Folder } from 'lucide-react'
import { csvValues, isImageReference, type CsvColumn } from '@core/csvTable'
import { useEntries } from '../workbench/Directory'
import { directorySource } from '../sources/runtime'
import { dirOf } from '../ui/ops'
import { useUi } from '../ui/store'

const encode = (items: string[]) =>
  items.some((v) => v.includes('|') || v.startsWith('[')) ? JSON.stringify(items) : items.join('|')
function relativeImage(dir: string, path: string) {
  const a = dir.split(/[/\\]/).filter(Boolean),
    b = path.split(/[/\\]/).filter(Boolean)
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return '../'.repeat(a.length - i) + b.slice(i).join('/')
}

export function CellChoices({
  column,
  dir,
  value,
  change,
}: {
  column: CsvColumn
  dir: string
  value: string
  change: (value: string) => void
}) {
  const tr = useT()
  const [folder, open] = useState(dir)
  const root = useUi((s) => s.root?.path)
  const items = useEntries(column.type === 'attachment' ? folder : undefined)
  const current = csvValues(value)
  const toggle = (item: string) =>
    change(encode(current.includes(item) ? current.filter((v) => v !== item) : [...current, item]))
  if (column.type === 'attachment') {
    const choices = items?.filter((e) => e.kind === 'dir' || isImageReference(e.name))
    return (
      <div className="cell-images" aria-label="选择表格图片">
        <div>
          <button title="上级目录" disabled={folder === root || !root} onClick={() => open(dirOf(folder))}>
            <ArrowUp />
            {folder.split(/[/\\]/).at(-1) || '工作区'}
          </button>
          <span>点选图片 · 已选 {current.length} 张</span>
        </div>
        <div>
          {!choices
            ? '加载中…'
            : !choices.length
              ? '这个目录还没有图片'
              : choices.map((item) => {
                  const path = relativeImage(dir, item.path)
                  const active = current.includes(path)
                  return (
                    <button
                      key={item.id}
                      title={path}
                      aria-label={(item.kind === 'dir' ? '进入目录 ' : '选择图片 ') + item.name}
                      aria-pressed={active}
                      onClick={() => (item.kind === 'dir' ? open(item.path) : toggle(path))}
                    >
                      {item.kind === 'dir' ? (
                        <Folder />
                      ) : (
                        <img src={directorySource.contentUrl(item)} loading="lazy" alt="" />
                      )}
                      <span>{item.name}</span>
                      {active && <Check />}
                    </button>
                  )
                })}
        </div>
      </div>
    )
  }
  if (column.type !== 'singleSelect' && column.type !== 'multiSelect') return null
  const tags = [
    ...new Set([
      ...(column.options ?? []),
      ...(/^(状态|status)$/i.test(column.name) ? ['待创作', tr('进行中'), '待审核', tr('已完成')] : []),
    ]),
  ]
  if (!tags.length) return null
  return (
    <div className="cell-tags">
      {tags.map((tag) => (
        <button
          key={tag}
          aria-pressed={column.type === 'singleSelect' ? tag === value : current.includes(tag)}
          onClick={() => (column.type === 'singleSelect' ? change(tag) : toggle(tag))}
        >
          {tag}
        </button>
      ))}
    </div>
  )
}
