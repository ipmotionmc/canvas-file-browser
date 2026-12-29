import assert from 'node:assert/strict'
import test from 'node:test'
import type { Entry } from '../src/core/types.ts'
import { generationGroup } from '../src/renderer/src/canvas/generationGroup.ts'

const dir = { id: 1, name: '素材' }
const file: Entry = { id: 'file', name: 'a.seed.json', path: '/a.seed.json', kind: 'file', fileType: 'text', mtime: 0, size: 1 }
const nodes = (...entries: Partial<Entry>[]) => entries.map((entry, id) => ({ id, entry: { ...file, ...entry } }))

test('generation groups ignore ordinary files, audio, duplicate recipes and nested folders', () => {
  assert.equal(generationGroup(dir, nodes(
    { fileType: 'image' }, { kind: 'dir' }, { seed: { kind: 'audio', state: 'draft', phase: '草稿' } },
    { seed: { kind: 'image', state: 'used', phase: '已使用' } }
  ), undefined, 0), undefined)
})

test('generation groups separate retries, missing results, linked media and pending drafts', () => {
  const entries = nodes(
    { seed: { kind: 'video', state: 'running', phase: '下载暂时中断，等待重试（1/5）' } },
    { seed: { kind: 'image', state: 'succeeded', phase: '已完成' } },
    { fileType: 'video', name: '片头.mp4', seedSlot: { ...file, manual: true } },
    { seed: { kind: 'image', state: 'failed', phase: '生成服务返回错误' } },
    { seed: { kind: 'video', state: 'draft', phase: '草稿' } }
  )
  const group = generationGroup(dir, entries, undefined, 500)!
  assert.deepEqual(group.items.map(item => item.status), ['等待重试', '未找到成品', '已关联', '生成失败', '待生成'])
  assert.deepEqual([group.active, group.ready, group.issues], [1, 1, 2])
  const after = generationGroup(dir, entries.slice(1), group, 1000)!
  assert.equal(after.visibleUntil, 7000)
  assert.equal(generationGroup(dir, entries.slice(1), after, 5000)?.visibleUntil, 7000)
})
