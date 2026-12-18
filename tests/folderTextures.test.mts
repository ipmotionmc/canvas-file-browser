import test from 'node:test'
import assert from 'node:assert/strict'
import { Node } from '../src/renderer/src/canvas/engine.ts'
import { paintFolderOverview } from '../src/renderer/src/canvas/folderOverview.ts'
import { FolderTextures } from '../src/renderer/src/canvas/folderTextures.ts'
import type { Entry } from '../src/core/types.ts'

const portrait = { width: 9, height: 16 } as ImageBitmap
function context() {
  const draws: unknown[][] = []
  const ctx = new Proxy({ createLinearGradient: () => ({ addColorStop() {} }), drawImage: (...args: unknown[]) => draws.push(args) }, {
    get: (target, key) => key in target ? target[key as keyof typeof target] : () => {}
  }) as unknown as CanvasRenderingContext2D
  return { ctx, draws }
}

Object.assign(globalThis, { document: { createElement: () => {
  const { ctx, draws } = context()
  return { width: 0, height: 0, getContext: () => ctx, draws }
} } })

function gallery(count: number, parent: Node | null = null) {
  const group = new Node('group', 'dir', parent, null)
  group.width = group.height = 1000
  group.state = 'loaded'
  group.originX = -100
  group.originY = -50
  group.children = Array.from({ length: count }, (_, index) => {
    const name = index + '.png'
    const entry: Entry = { id: group.id + name, path: '/' + group.id + '/' + name, name, kind: 'file', fileType: 'image', mtime: 1, size: 32 }
    const file = new Node(name, 'file', group, entry)
    file.width = file.height = 80
    file.pos = { x: index % 10 * 100 - 90, y: Math.floor(index / 10) * 100 - 40 }
    return file
  })
  return group
}

test('projection keeps all 80 images, negative origins, media shape and stacking order', () => {
  const group = gallery(80)
  group.children![0].z = 1
  for (const edge of [100, 500]) {
    const { ctx, draws } = context()
    const scale = edge / group.width
    paintFolderOverview(ctx, group, { x: 10, y: 20, w: edge, h: edge }, () => portrait)
    assert.equal(draws.length, 80)
    assert.deepEqual(draws.at(-1), [portrait, 10 + 27.5 * scale, 20 + 10 * scale, 45 * scale, 80 * scale])
    assert.deepEqual(draws.at(-2), [portrait, 10 + 927.5 * scale, 20 + 710 * scale, 45 * scale, 80 * scale])
  }
})

test('a distant group is composed once, even when zoom starts at two pixels', () => {
  const { ctx, draws } = context()
  const group = gallery(80), textures = new FolderTextures()
  let peeks = 0
  function frame(w: number, settled: boolean) {
    textures.beginFrame()
    textures.draw(ctx, group, { x: 5, y: 12, w, h: w }, 1, settled,
      () => { peeks++; return portrait }, () => assert.fail('already cached'))
  }
  frame(2, false)
  frame(100, true)
  frame(135, false)
  assert.equal(peeks, 80)
  assert.equal(draws.length, 3)
  assert.equal(draws[0][0], draws[2][0])
  frame(135, true)
  assert.equal(peeks, 160)
  assert.equal((draws[0][0] as HTMLCanvasElement).width, 0)
  assert.equal((draws[3][0] as HTMLCanvasElement).width, 256)
})

test('only direct previews are requested at rest, and only matching revisions refresh the texture', () => {
  const { ctx, draws } = context()
  const group = gallery(1), textures = new FolderTextures()
  const child = gallery(1, group)
  child.s = .5
  group.children!.push(child)
  const file = group.children![0].entry!
  const requests: string[] = []
  let ready = false, peeks = 0
  function frame(settled: boolean) {
    textures.beginFrame()
    textures.draw(ctx, group, { x: 0, y: 0, w: 100, h: 100 }, 1, settled,
      entry => { peeks++; return ready && entry === file ? portrait : null },
      entry => requests.push(entry.id))
  }
  frame(false)
  assert.deepEqual(requests, [])
  textures.imageReady({ ...file, mtime: 2 })
  frame(true)
  assert.deepEqual(requests, [file.id])
  assert.equal(peeks, 2)
  ready = true
  textures.imageReady(file)
  frame(false)
  assert.equal(peeks, 2)
  frame(true)
  assert.equal(peeks, 4)
  assert.notEqual(draws[3][0], draws[0][0])
  assert.deepEqual(requests, [file.id])
  textures.invalidate(child)
  assert.equal(textures.size, 0)
  assert.equal((draws[3][0] as HTMLCanvasElement).width, 0)
})

test('the texture pixel budget releases old surfaces and never blanks an uncached group', () => {
  const { ctx, draws } = context()
  const textures = new FolderTextures(128 * 128)
  textures.beginFrame()
  for (let i = 0; i < 3; i++)
    textures.draw(ctx, gallery(1), { x: 0, y: 0, w: 100, h: 100 }, 1, true, () => portrait, () => {})
  assert.equal(textures.size, 1)
  assert.equal((draws[0][0] as HTMLCanvasElement).width, 0)
  assert.equal((draws[1][0] as HTMLCanvasElement).width, 128)
  assert.equal(draws[2][0], portrait)
  textures.clear()
  assert.equal((draws[1][0] as HTMLCanvasElement).width, 0)
})

test('dense Retina views converge within the pixel budget and regain detail after zooming in', () => {
  const { ctx, draws } = context()
  const groups = Array.from({ length: 144 }, () => gallery(2))
  const textures = new FolderTextures()
  let peeks = 0
  function frame(count: number, moving = false, size = 96) {
    textures.beginFrame()
    for (let i = 0; i < count; i++)
      textures.draw(ctx, groups[i], { x: 0, y: 0, w: size, h: size }, 2, !moving,
        () => { peeks++; return portrait }, () => {})
  }
  frame(groups.length)
  assert.equal(textures.needsFrame, true)
  for (let i = 1; i < 100 && textures.needsFrame; i++) frame(groups.length)
  assert.equal(textures.needsFrame, false)
  assert.equal(textures.size, groups.length)
  const warmed = peeks
  for (let i = 0; i < 60; i++) frame(groups.length, true, 96 + 11 * Math.sin(i * .07))
  assert.equal(peeks, warmed)
  const compact = draws.at(-1)![0] as HTMLCanvasElement
  assert.equal(compact.width, 128)
  frame(1, true)
  frame(1, true)
  assert.equal(peeks, warmed)
  frame(1)
  assert.equal((draws.at(-1)![0] as HTMLCanvasElement).width, 256)
  assert.equal(peeks, warmed + 2)
})

test('visible arrivals fade in place, batch further arrivals and release both layers on invalidation', () => {
  const { ctx, draws } = context()
  const group = gallery(2), textures = new FolderTextures()
  const a = group.children![0].entry!, b = group.children![1].entry!
  const ready = new Set<Entry>()
  const alphas: number[] = []
  ctx.globalAlpha = .8
  ctx.drawImage = (...args: unknown[]) => { draws.push(args); alphas.push(ctx.globalAlpha) }
  const frame = (time: number) => {
    draws.length = alphas.length = 0
    textures.beginFrame(time)
    textures.draw(ctx, group, { x: 2, y: 4, w: 100, h: 100 }, 1, true,
      entry => ready.has(entry) ? portrait : null, () => {})
    assert.equal(ctx.globalAlpha, .8)
    return draws.map(draw => draw[0] as HTMLCanvasElement)
  }
  const [initial] = frame(0)
  ready.add(a); textures.imageReady(a)
  const [, first] = frame(10)
  assert.equal(textures.needsFrame, true)
  assert.deepEqual(alphas, [.8, 0])
  assert.notEqual(first, initial)
  ready.add(b); textures.imageReady(b)
  const mid = frame(95)
  assert.equal(mid[0], initial)
  assert.equal(mid[1], first)
  assert.equal(alphas[1], .4)
  const [previous, latest] = frame(190)
  assert.equal(previous, first)
  assert.notEqual(first, latest)
  assert.equal(initial.width, 0)
  textures.invalidate(group)
  assert.equal(first.width, 0)
  assert.equal(latest.width, 0)
})

test('texture fades yield to memory pressure, reduced motion and leaving the viewport', () => {
  for (const reason of ['budget', 'reduced', 'offscreen', 'pressure']) {
    const { ctx, draws } = context()
    ctx.globalAlpha = 1
    const group = gallery(1), textures = new FolderTextures(128 ** 2 * (reason === 'budget' ? 1 : 2))
    const file = group.children![0].entry!
    const box = { x: 0, y: 0, w: 100, h: 100 }
    textures.beginFrame(0)
    textures.draw(ctx, group, box, 1, true, () => null, () => {})
    const old = draws[0][0] as HTMLCanvasElement
    textures.imageReady(file)
    if (reason === 'offscreen') textures.beginFrame(5)
    textures.beginFrame(reason === 'reduced' ? undefined : 10)
    textures.draw(ctx, group, box, 1, true, () => portrait, () => {})
    if (reason === 'pressure') {
      assert.ok(old.width > 0)
      textures.draw(ctx, gallery(1), box, 1, true, () => portrait, () => {})
      assert.equal(textures.size, 2)
    } else assert.equal(draws.length, 2)
    assert.equal(old.width, 0)
    textures.clear()
    assert.ok(draws.every(draw => (draw[0] as HTMLCanvasElement).width === 0))
  }
})

test('compact seed covers follow cached images in other directories without starting reads', () => {
  const { ctx, draws } = context()
  const group = gallery(1), textures = new FolderTextures()
  const entry = group.children![0].entry!
  const ref = { ...entry, id: 'lake', path: '/refs/lake.jpg' }
  entry.seed = { state: 'draft', kind: 'image', phase: '草稿', coverPath: 'refs/lake.jpg' }
  entry.fileType = 'text'
  let ready = false, visible = true
  const frame = () => {
    textures.beginFrame()
    textures.draw(ctx, group, { x: 0, y: 0, w: 110, h: 110 }, 1, true,
      image => { assert.equal(image, ref); return ready ? portrait : null },
      () => assert.fail('distant covers must only use cached thumbnails'),
      path => visible && path === 'refs/lake.jpg' ? ref : undefined)
    return draws.at(-1)![0] as { draws: unknown[][] }
  }
  assert.equal(frame().draws.length, 0)
  ready = true
  textures.imageReady(ref)
  const loaded = frame()
  assert.equal(loaded.draws[0][0], portrait)
  textures.coversChanged()
  assert.equal(frame(), loaded)
  visible = false
  textures.coversChanged()
  assert.equal(frame().draws.length, 0)
  visible = true
  textures.coversChanged()
  assert.equal(frame().draws[0][0], portrait)
})

test('compact projections release temporary seed artwork even if the poster never decodes', t => {
  let time = 10
  t.mock.method(performance, 'now', () => time)
  const { ctx, draws } = context()
  const group = gallery(1), textures = new FolderTextures()
  const file = group.children![0]
  file.entry!.seedSlot = { id: 'seed', name: 'draft.seed.json', path: '/draft.seed.json', aspectRatio: '9:16' }
  file.seedReveal = { card: { state: 'running', kind: 'image', phase: '生成中', promptPreview: 'lake' }, expires: 4010 }
  const frame = () => {
    textures.beginFrame()
    textures.draw(ctx, group, { x: 0, y: 0, w: 110, h: 110 }, 1, true, () => null, () => {})
    return draws.at(-1)![0] as HTMLCanvasElement
  }
  const first = frame()
  time = 4009
  assert.equal(frame(), first)
  time = 4010
  const expired = frame()
  assert.equal(first.width, 0)
  time = 5000
  assert.equal(frame(), expired)
})
