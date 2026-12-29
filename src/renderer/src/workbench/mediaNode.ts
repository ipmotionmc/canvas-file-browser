import type { Entry } from '@core/types'
import { nodeTitle, parseSeed, seedLimit, type Seed, type SeedCard } from '@core/seed'
import { engine, source } from '../App'
import { seedHost } from '../sources/runtime'
import { useAgent } from '../agent/store'
import { dirOf, toast } from '../ui/ops'
import { useUi, type SeedDraft } from '../ui/store'

/** What people see on the canvas is an image, a video or an audio node. The `.seed.json` file behind an
 * unfinished one is only the record of its prompt, and the interface never asks anyone to manage it. */
export type NodeKind = Seed['kind']

export const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/^Error invoking remote method .*?: (?:Error: )?/, '')
    : '操作失败，请重试'

export async function readSeed(file: Entry) {
  if (file.size > seedLimit) throw Error('提示词不能超过 128 KiB')
  const res = await fetch(source.contentUrl(file))
  if (!res.ok) throw Error('无法读取提示词')
  return parseSeed(await res.text())
}
/** Nothing has been generated from this prompt yet, so it can still change in place. */
export const unwritten = (card?: SeedCard) => card?.state === 'draft' && !card.jobId && !card.result
/** A failed attempt can go again in the same node, unless its references belong to another directory. */
export const retryable = (card?: SeedCard) => card?.state === 'failed' && !card.referenceBase && !!seedHost.renew

type Composer = { settle: () => Promise<boolean>; covers: (point: { x: number; y: number }) => boolean }
const keys = new WeakMap<SeedDraft, number>()
let opened = 0
/** Each opening of the prompt box is a new one, never the previous box with new contents. */
export function draftKey(draft: SeedDraft) {
  if (!keys.has(draft)) keys.set(draft, ++opened)
  return keys.get(draft)!
}
let composer: Composer | null = null
export function bindComposer(next: Composer) {
  composer = next
  return () => { if (composer === next) composer = null }
}
/** Put away the open prompt box, keeping what was written. False when it needs the user first. */
export async function settleComposer() {
  return !useUi.getState().seedDraft || !composer || composer.settle()
}

/** Open the prompt box. Whatever was being written is kept in its own node first. */
export async function composeSeed(draft: SeedDraft) {
  const open = useUi.getState().seedDraft
  if (open) {
    if (open.editPath && open.editPath === draft.editPath) {
      if (draft.focus !== false) document.querySelector<HTMLElement>('.seed-composer .cm-content')?.focus()
      return
    }
    const root = useUi.getState().root?.path
    if (!(await settleComposer()) || useUi.getState().root?.path !== root) return
  }
  useUi.getState().set({ seedDraft: draft, preview: null, inspectorOpen: false })
}

/** A new empty node. Without a point it goes to the middle of the view. */
export function addNode(kind: NodeKind, dir: string, point?: { x: number; y: number }) {
  const stage = document.getElementById('stage')?.getBoundingClientRect()
  const at = point ?? (stage && { x: stage.x + stage.width / 2, y: stage.y + stage.height * .36 })
  const anchor = useUi.getState().mode === 'canvas' && at ? engine?.seedAnchor(dir, at.x, at.y) : undefined
  return composeSeed({ dir, kind, anchor })
}

/** Open an unfinished node on its own prompt. False when it has to be shown as a record instead. */
export async function openNode(entry: Entry, focus = true) {
  const retry = retryable(entry.seed)
  if (!retry && !unwritten(entry.seed)) return false
  try {
    const initial = await readSeed(entry)
    // Made before audio generation. It can only be linked to a recording that already exists.
    if (initial.model === 'unconfigured') return false
    if (!focus && useUi.getState().selected?.path !== entry.path) return true
    await composeSeed({ dir: dirOf(entry.path), initial, editPath: entry.path, retry, focus })
  } catch (error) {
    toast(errorText(error), { kind: 'bad' })
  }
  return true
}

/** One click on the canvas: finish the open prompt, then open the one that was clicked. */
export async function tapNode(entry: Entry | null, point: { x: number; y: number }) {
  const open = useUi.getState().seedDraft
  if (open) {
    if (composer?.covers(point) || (entry && entry.path === open.editPath)) return
    if (!(await settleComposer())) return
  }
  if (entry && unwritten(entry.seed)) await openNode(entry, false)
}

export async function retryNode(entry: Entry) {
  const seed = await readSeed(entry), next = { ...seed, seedId: crypto.randomUUID(),
    outputName: nodeTitle(entry.name) + seed.outputName.slice(seed.outputName.lastIndexOf('.')) } as Seed
  try {
    await seedHost.renew!(entry.path, seed, next)
    await seedHost.submit(entry.path, next, useAgent.getState().activeId)
  } finally {
    await engine?.refresh([dirOf(entry.path)])
  }
}
