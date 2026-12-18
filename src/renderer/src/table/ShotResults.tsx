import { Select } from '../ui/Select'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Film, Image as ImageIcon, LocateFixed, Music, Table2 } from 'lucide-react'
import type { Entry } from '@core/types'
import { entryRevision } from '@core/types'
import { kindLabel, seedStatusLabel, type ShotLink } from '@core/seed'
import { shotVersions, tableLookup, type shotIndex, type ShotVersion } from '@core/shotLinks'
import { engine } from '../App'
import { directorySource, desktop } from '../sources/runtime'
import { dirOf, toast } from '../ui/ops'
import { useUi } from '../ui/store'

export function useShotVersions(entry: Entry, index: ReturnType<typeof shotIndex>, refresh: number, enabled: boolean) {
  const [siblings, load] = useState<Entry[]>([])
  const [error, fail] = useState(false)
  const dir = dirOf(entry.path)
  const updated = useUi((s) => s.refresh)
  useEffect(() => {
    if (!enabled) return
    let active = true
    directorySource.list(dir).then(
      (files) => {
        if (active) {
          load(files)
          fail(false)
        }
      },
      () => {
        if (active) {
          load([])
          fail(true)
        }
      }
    )
    return () => {
      active = false
    }
  }, [dir, refresh, updated, enabled])
  const data = useMemo(() => shotVersions(entry, siblings, index), [entry, siblings, index])
  return { ...data, error }
}

export function ShotLinkButton({ dir, link, seedId, compact }: { dir: string; link?: ShotLink; seedId?: string; compact?: boolean }) {
  if (!link) return null
  async function back(link: ShotLink) {
    const state = useUi.getState()
    try {
      const table = tableLookup(await directorySource.list(dir))(link)
      const now = useUi.getState()
      if (
        now.root?.path !== state.root?.path ||
        now.preview !== state.preview ||
        now.selected?.path !== state.selected?.path
      )
        return
      if (!table) throw Error()
      now.open([table], 0, { link, seedId })
    } catch {
      toast('当前文件夹中找不到来源表格', { kind: 'bad' })
    }
  }
  return (
    <button
      title={
        link.table +
        ' · ' +
        ('shot' in link
          ? '镜号 ' + link.shot
          : 'cells' in link
            ? link.cells.length + ' 个单元格'
            : '第 ' + (link.row + 1) + ' 行')
      }
      aria-label="回到表格"
      onClick={() => void back(link)}
    >
      <Table2 />
      {!compact && '回到表格'}
    </button>
  )
}

async function locate(target: Entry) {
  const active = engine
  if (!active) return
  const state = useUi.getState()
  try {
    await active.refresh([dirOf(target.path)])
    const now = useUi.getState()
    if (
      engine !== active ||
      now.root?.path !== state.root?.path ||
      now.preview?.files[now.preview.index]?.path !== state.preview?.files[state.preview.index]?.path
    )
      return
    now.set({ preview: null, mode: 'canvas' })
    active.closeReader()
    const error = await active.reveal(target.path)
    if (error) toast(error, { kind: 'bad' })
  } catch {
    toast('无法定位，请刷新后重试', { kind: 'bad' })
  }
}

// Request thumbnails only when a row approaches the visible region.
function Cover({ file }: { file: Entry }) {
  const box = useRef<HTMLSpanElement>(null)
  const revision = entryRevision(file)
  const [url, set] = useState('')
  useEffect(() => {
    let live = true,
      blob = ''
    const el = box.current!
    const observer = new IntersectionObserver(
      ([info]) => {
        if (!info.isIntersecting || !live) return
        observer.disconnect()
        const original = directorySource.contentUrl(file)
        if (!desktop) {
          set(original)
          return
        }
        directorySource
          .thumbnail(file, 128)
          .catch(() => null)
          .then((image) => {
            if (!live) return
            if (image) blob = URL.createObjectURL(image)
            set(blob || original)
          })
      },
      { root: el.closest('.csv-scroll'), rootMargin: '120px' }
    )
    observer.observe(el)
    return () => {
      live = false
      observer.disconnect()
      if (blob) URL.revokeObjectURL(blob)
    }
  }, [revision])
  return (
    <span className="shot-cover" ref={box}>
      {!url ? (
        <ImageIcon />
      ) : file.fileType === 'video' && !url.startsWith('blob:') ? (
        <video muted playsInline preload="metadata" src={url + '#t=0.01'} />
      ) : (
        <img alt={file.name} src={url} />
      )}
    </span>
  )
}

export function ShotResult({ list, disabled, focus }: { list?: ShotVersion[]; disabled: boolean; focus?: string }) {
  const [choice, choose] = useState<string | undefined>(focus)
  if (!list?.length) return <td className="shot-blank">—</td>
  const current = list.find((v) => v.seed.seed?.seedId === choice) ?? list[0]
  const { seed, result } = current,
    card = seed.seed!,
    target = result ?? seed
  const Icon = card.kind === 'video' ? Film : card.kind === 'audio' ? Music : ImageIcon
  const kind = card.kind ? kindLabel[card.kind] : '种子'
  const status = seedStatusLabel(card)
  return (
    <td className="shot-cell">
      <div>
        <button
          className="shot-open"
          data-state={card.state}
          disabled={disabled}
          title={[target.name, card.phase, card.promptPreview].filter(Boolean).join('\n')}
          onClick={() => useUi.getState().open([target], 0)}
        >
          {result && result.fileType !== 'audio' ? (
            <Cover key={entryRevision(result)} file={result} />
          ) : (
            <span className="shot-cover">
              <Icon />
            </span>
          )}
          <span>
            {status}
            <small>{kind}</small>
          </span>
        </button>
        {list.length > 1 && (
          <Select
            disabled={disabled}
            label="切换生成记录"
            value={seed.path}
            onChange={(path) => choose(list.find((v) => v.seed.path === path)?.seed.seed?.seedId)}
            options={list.map((v, i) => ({
              value: v.seed.path,
              shortLabel: 'V' + (list.length - i),
              label: 'V' + (list.length - i) + ' · ' + v.seed.name + ' · ' + seedStatusLabel(v.seed.seed!),
            }))}
          />
        )}
        <button
          className="shot-locate"
          disabled={disabled}
          title={'在画布定位 ' + target.name}
          aria-label={'在画布定位 ' + target.name}
          onClick={() => void locate(target)}
        >
          <LocateFixed />
        </button>
      </div>
    </td>
  )
}
