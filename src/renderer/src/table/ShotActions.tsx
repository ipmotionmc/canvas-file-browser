import { Select } from '../ui/Select'
import { useT } from '../preferences/i18n'
import { useState } from 'react'
import { ChevronLeft, Type, Copy, Film, ImageIcon, Sparkles, X } from 'lucide-react'
import type { Entry } from '@core/types'
import { seedName, type Seed } from '@core/seed'
import { copyRows } from '@core/csvEdit'
import type { shotIndex } from '@core/shotLinks'
import { csvValues, type CsvAttachment, type CsvColumn } from '@core/csvTable'
import {
  materialImages,
  materialSeed,
  type Material,
  shotImages,
  shotSeed,
  shotSeconds,
  type ShotRow,
} from '@core/storyboard'
import { desktop, host, assetRoot, directorySource } from '../sources/runtime'
import { rpc } from '../sources/cloud'
import { referenceEntry } from '../agent/actions'
import { engine } from '../App'
import { dirOf, toast } from '../ui/ops'
import { settleComposer } from '../workbench/mediaNode'
import { useUi } from '../ui/store'
import { pathFrom } from '@core/seedSelection'

export function ShotActions({
  entry,
  columns,
  rows,
  clear,
  revision,
  index,
  picks,
  preset,
  setPreset,
  attachments,
  setPicks,
  linked,
  link,
}: {
  entry: Entry
  columns: CsvColumn[]
  rows: ShotRow[]
  clear: () => void
  revision?: string
  index: ReturnType<typeof shotIndex>
  picks?: Material[]
  preset: boolean
  setPreset: (v: boolean) => void
  attachments: Map<string, CsvAttachment>
  setPicks: (v: Material[]) => void
  linked: boolean
  link: (v: boolean) => void
}) {
  const tr = useT()
  const [busy, setBusy] = useState(false)
  const [batch, prepare] = useState<Seed[]>()
  const [error, report] = useState('')
  const dir = dirOf(entry.path)
  const durations = preset && !picks ? rows.map((row) => shotSeconds(columns, row) ?? NaN) : []
  const total = durations.length && durations.every((n) => Number.isFinite(n) && n > 0)
    ? Number(durations.reduce((a, b) => a + b, 0).toFixed(2))
    : undefined
  const copy = () =>
    picks ? picks.map((p) => p.value).join('\n') : copyRows([columns.map((c) => c.name), ...rows.map((r) => r.cells)])
  const agent = () => {
    if (picks) {
      referenceEntry(
        entry,
        '从「' +
          entry.name +
          '」按顺序选取了以下内容。\n' +
          copyRows([
            ['记录号', '列名', '用途', '内容'],
            ...picks.map((p) => [String(p.row + 1), columns[p.column].label, p.image ? tr('参考图') : '文字', p.value]),
          ]) +
          '\n'
      )
      return
    }
    const records = rows.map((r) => [String(r.index + 1), ...r.cells])
    referenceEntry(
      entry,
      '已选「' +
        entry.name +
        '」中的 ' +
        rows.length +
        ' 条记录（按当前视图顺序，记录号从 1 开始，不含表头）。以下为表格数据。\n' +
        copyRows([['记录号', ...columns.map((c) => c.name)], ...records]) +
        '\n'
    )
  }
  async function create(kind: 'image' | 'video') {
    const state = useUi.getState()
    const root = state.root
    if (!root || busy) return
    if (!(await settleComposer())) return report('请先完成正在写的提示词')
    if (rows.length > 20) return report('每次最多添加 20 个节点，请减少选择')
    setBusy(true)
    report('')
    try {
      if (revision && (await host.csv.read(entry.path)).contentRevision !== revision)
        throw Error('表格内容已变化，请重新选择')
      const refs = picks
        ? materialImages(picks)
        : [...new Set(rows.flatMap((row) => shotImages(columns, row, kind, preset)))]
      if (refs.length > 180) throw Error('参考图片过多，请减少选择')
      const files = refs.length ? await host.csv.attachments(entry.path, refs) : []
      const paths = new Map<string, string>()
      for (const f of files) if (f.path) paths.set(f.reference, pathFrom(assetRoot(root.path), f.path))
      const names = (await directorySource.list(dir)).map(({ name }) => ({ name }))
      const seeds = picks
        ? [materialSeed(kind, picks, paths, names)]
        : rows.map((row) => {
            try {
              const seed = shotSeed(kind, columns, row, paths, names, preset)
              names.push({ name: seedName(seed) })
              return seed
            } catch (e) {
              throw Error('第 ' + (row.index + 1) + ' 条记录 · ' + (e as Error).message)
            }
          })
      if (linked)
        seeds.forEach((seed, i) => {
          seed.tableSource = picks ? index.materials(entry, picks) : index.link(entry, rows[i].index)
          if (!seed.tableSource) throw Error('当前表格无法保留来源，可取消勾选「关联原表」继续创作')
        })
      const live = useUi.getState()
      if (
        live.root?.path !== root.path ||
        live.preview?.files[live.preview.index]?.path !== state.preview?.files[state.preview.index]?.path ||
        live.seedDraft
      )
        return
      if (seeds.length === 1) live.set({ seedDraft: { dir, initial: seeds[0], tablePath: entry.path } })
      else prepare(seeds)
    } catch (e) {
      report((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function saveBatch() {
    if (!batch || busy) return
    setBusy(true)
    report('')
    const root = useUi.getState().root?.path
    let saved = 0,
      last = ''
    try {
      if ((await host.csv.read(entry.path)).contentRevision !== revision) throw Error('表格内容已变化，请重新选择')
      for (const seed of batch) {
        if (useUi.getState().root?.path !== root) throw Error('工作区已切换')
        last = await (desktop ? window.desktop.seeds.save(dir, seed) : rpc('saveSeed', dir, seed))
        saved++
      }
      toast('已保存 ' + saved + ' 个节点，还没有生成', { kind: 'ok', goto: last })
      clear()
    } catch (e) {
      prepare(undefined)
      report((saved ? '已保存 ' + saved + ' 份，剩余未保存。' : '') + (e as Error).message)
    } finally {
      if (saved && useUi.getState().root?.path === root) {
        useUi.getState().set({ refresh: useUi.getState().refresh + 1 })
        void engine?.refresh([dir])
      }
      setBusy(false)
    }
  }
  return (
    <div className="shot-actions">
      <div>
        <button disabled={busy} aria-label="清除选择" onClick={clear}>
          <X />
        </button>
        <strong>
          {picks
            ? '已取 ' + picks.length + ' ' + tr('项')
            : tr('已选') + ' ' + rows.length + ' 行' + (total !== undefined ? ' · ' + total + ' 秒' : '')}
        </strong>
        {!batch && !picks && (
          <Select
            label="按行取材方式"
            value={preset ? 'storyboard' : 'all'}
            disabled={busy}
            onChange={(value) => {
              setPreset(value === 'storyboard')
              report('')
            }}
            options={[
              { value: 'all', label: tr('整行取材') },
              { value: 'storyboard', label: tr('分镜预设') },
            ]}
          />
        )}
        {!batch && (
          <label title="只在节点上记住来源，不修改表格">
            <input type="checkbox" disabled={busy} checked={linked} onChange={(e) => link(e.target.checked)} />
            关联原表
          </label>
        )}
        {batch ? (
          <>
            <span>将在表格旁添加 {batch.length} 个{batch[0].kind === 'image' ? tr('图片') : tr('视频')}节点，先不生成</span>
            <button disabled={busy} onClick={() => prepare(undefined)}>
              返回
            </button>
            <button disabled={busy} className="shot-primary" onClick={saveBatch}>
              添加 {batch.length} 个节点
            </button>
          </>
        ) : (
          <>
            <button
              title={picks ? '按选取顺序复制' : '复制所选行和表头，可粘贴到其他表格'}
              onClick={() =>
                host
                  .copyText(copy())
                  .then(() => toast('已复制所选内容'))
                  .catch(() => report('无法复制表格'))
              }
            >
              <Copy />
              {tr('复制')}</button>
            {desktop && (
              <button onClick={agent}>
                <Sparkles />
                {tr('交给 Agent')}</button>
            )}
            <button disabled={busy} onClick={() => create('image')}>
              <ImageIcon />
              {rows.length > 1 ? tr('批量图片') : tr('生图')}
            </button>
            <button disabled={busy} onClick={() => create('video')}>
              <Film />
              {rows.length > 1 ? tr('批量视频') : tr('生视频')}
            </button>
          </>
        )}
      </div>
      {picks && (
        <div className="material-tray">
          {picks.map((p, i) => (
            <div key={p.row + '-' + p.column}>
              {i > 0 && (
                <button
                  disabled={busy}
                  title="向前移动"
                  aria-label={'前移第 ' + (i + 1) + ' ' + tr('项')}
                  onClick={() => {
                    const next = [...picks]
                    next.splice(i, 1)
                    next.splice(i - 1, 0, p)
                    setPicks(next)
                  }}
                >
                  <ChevronLeft />
                </button>
              )}
              <button
                disabled={busy}
                title={
                  '第 ' +
                  (p.row + 1) +
                  ' 行 · ' +
                  columns[p.column].label +
                  ' · 点击切换为' +
                  (p.image ? '文字' : tr('参考图'))
                }
                aria-label={'第 ' + (i + 1) + ' 项用作' + (p.image ? tr('参考图') : '文字')}
                onClick={() => setPicks(picks.map((item) => (item === p ? { ...p, image: !p.image } : item)))}
              >
                {p.image ? (
                  attachments.get(csvValues(p.value)[0])?.url ? (
                    <img src={attachments.get(csvValues(p.value)[0])?.url} alt="" />
                  ) : (
                    <ImageIcon />
                  )
                ) : (
                  <Type />
                )}
                <span>{p.value}</span>
              </button>
              <button
                disabled={busy}
                aria-label={'移除第 ' + (i + 1) + ' ' + tr('项')}
                onClick={() => setPicks(picks.filter((item) => item !== p))}
              >
                <X />
              </button>
            </div>
          ))}
        </div>
      )}
      {batch && (
        <ol>
          {batch.map((seed) => (
            <li key={seed.seedId}>
              <b>{seedName(seed)}</b>
              <span>{seed.prompt}</span>
            </li>
          ))}
        </ol>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
