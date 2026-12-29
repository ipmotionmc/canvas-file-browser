import test from 'node:test'
import assert from 'node:assert/strict'
import type { SeedCard } from '../src/core/seed.ts'
import { artworkKey } from '../src/renderer/src/canvas/seedArtwork.ts'
import { paintSeed } from '../src/renderer/src/canvas/seedCard.ts'

const draft: SeedCard = {
  seedId: 'A', state: 'draft', phase: '草稿', kind: 'image', promptPreview: '晨雾中的山脚，白鹭飞过成片的稻田，镜头停在远处的小屋。'
}
const filename = '晨光.seed.json'
function paint(card: SeedCard, width: number, height: number, opts: { overview?: boolean; preview?: boolean; cover?: boolean; motion?: boolean } = {}) {
  const labels: string[] = [], arcs: number[] = [], covers: unknown[] = []
  const ctx = new Proxy({
    measureText: (s: string) => ({ width: Array.from(s).length * 9 }),
    fillText: (s: string) => labels.push(s),
    createLinearGradient: () => ({ addColorStop() {} }),
    drawImage: (img: unknown) => covers.push(img),
    arc: (_x: number, _y: number, r: number, start: number) => { if (r === 4) arcs.push(start) },
  }, { get: (target, key) => key in target ? target[key as keyof typeof target] : () => {} }) as unknown as CanvasRenderingContext2D
  const img = opts.cover ? { width: 300, height: 180 } as ImageBitmap : null
  paintSeed(ctx, card, filename, { x: 10, y: 7, w: width, h: height }, img,
    opts.overview ? null : text => text, !!opts.motion, opts.preview)
  return { labels, arcs, covers }
}

test('seed artwork is stable across job transitions and distinguishes different seeds', () => {
  const key = artworkKey(draft, filename)
  assert.equal(artworkKey({ ...draft, state: 'running', phase: '生成中' }, '改名.seed.json'), key)
  assert.notEqual(artworkKey({ ...draft, seedId: 'B' }, filename), key)
})

test('compact seed cards favour a prompt excerpt, hover expands it, overview textures omit text', () => {
  const small = paint(draft, 120, 68)
  assert.equal(small.labels[0], '待生成')
  assert.match(small.labels[1], /^晨雾.*…$/)
  const hover = paint(draft, 196, 110, { preview: true })
  assert.equal(hover.labels.slice(1).join(''), draft.promptPreview)
  assert.deepEqual(paint(draft, 120, 68, { overview: true }).labels, [])
  assert.deepEqual(paint(draft, 45, 26).labels, [])
  assert.ok(paint(draft, 340, 180).labels.includes('晨光'))
})

test('a repeated shot heading is only omitted where the title is already visible', () => {
  const card = { ...draft, promptPreview: '晨光 · 镜头拉远' }
  assert.deepEqual(paint(card, 300, 180).labels.slice(1), ['镜头拉远', '晨光'])
  assert.deepEqual(paint(card, 196, 110, { preview: true }).labels.slice(1), ['镜头拉远'])
  assert.equal(paint(card, 140, 84).labels[1], card.promptPreview)
  assert.equal(paint({ ...draft, promptPreview: '晨光穿过树林' }, 300, 180).labels[1], '晨光穿过树林')
})

test('a live cover is explicitly labelled and missing references are not shown as actual covers', () => {
  const card = { ...draft, referenceCount: 2, coverPath: 'inputs/lake.jpg' }
  const full = paint(card, 300, 170, { cover: true })
  assert.equal(full.covers.length, 1)
  assert.ok(full.labels.includes('参考图'))
  assert.deepEqual(paint(card, 76, 48, { cover: true }).labels, ['参考'])
  assert.deepEqual(paint({ ...card, state: 'failed' }, 76, 48, { cover: true }).labels, ['生成失败'])
  const missing = paint(card, 300, 170)
  assert.equal(missing.covers.length, 0)
  assert.ok(missing.labels.includes('2 个参考'))
  assert.ok(!missing.labels.includes('参考图'))
})

test('only active seed tasks use an indeterminate arc and reduced motion holds it still', () => {
  const active: SeedCard = { ...draft, state: 'running', phase: '正在下载结果' }
  const still = paint(active, 220, 132)
  assert.deepEqual(still.arcs, [-.9])
  assert.ok(still.labels.includes('图片 · 下载中'))
  assert.notDeepEqual(paint(active, 220, 132, { motion: true }).arcs, still.arcs)
  assert.deepEqual(paint({ ...draft, state: 'failed' }, 220, 132, { motion: true }).arcs, [])
})

test('recovery and retry badges take priority over the generic download state', () => {
  const status = (phase: string) => paint({ ...draft, state: 'running', kind: 'video', phase }, 120, 68).labels[0]
  assert.equal(status('下载暂时中断，等待重试（1/5）'), '等待重试')
  assert.equal(status('正在恢复查询'), '恢复中')
  assert.equal(status('正在保存成品'), '保存中')
})
