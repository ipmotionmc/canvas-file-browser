import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentAnswer, GenerationGroup } from '../src/core/agent.ts'
import { Confirmations, describe, describePlan } from '../src/main/media/confirm.ts'
import { MediaService } from '../src/main/media/service.ts'
import type { GenerationProvider } from '../src/main/media/providers/contracts.ts'
import { groupCost } from '../src/core/mediaPrice.ts'
import { modelsFor, sizeAfterSwitch, sizesFor } from '../src/core/mediaModels.ts'
import { generationChoices } from '../src/main/agents/service.ts'

const picture = { requestId: 'p1', prompt: '一匹马', outputPath: 'horse.png' }
const clip = { requestId: 'v1', prompt: '推近', outputPath: 'egret.mp4', mode: 'frames' as const, references: ['first.png'], durationSeconds: 5, model: 'pixverse-v7' }
const prices = { 'nano-banana-2': { '1K': 30 }, 'gpt-image-2': { '1K/medium': 25, '2K/medium': 96, '1K/high': 96 }, 'pixverse-v7': { '720p': 32 }, 'seedance-2.0': { '720p': 80 } }

test('the user is shown every setting as it will be sent, job by job', () => {
  assert.deepEqual(describe('image', picture), { kind: 'image', count: 1, prompt: '一匹马', references: [], outputPath: 'horse.png', model: 'nano-banana-2',
    aspectRatio: '16:9', size: '1K', quality: undefined, jobs: [{ model: 'nano-banana-2', size: '1K', quality: undefined, ratio: '16:9', referenceKinds: [] }] })
  assert.equal(describe('image', { ...picture, model: 'gpt-image-2' }).quality, 'medium')
  // PixVerse keeps the first frame's shape; the reference is known as a picture by its name.
  assert.deepEqual(describe('video', clip).jobs, [{ model: 'pixverse-v7', size: '720p', seconds: 5, ratio: 'auto', mode: 'frames', referenceKinds: ['image'] }])
})

test('only models that can make every job are offered, at the sizes that fit', () => {
  const ids = (g: GenerationGroup) => modelsFor(g.kind, g.jobs).map(m => m.id)
  // A 16:9 picture: both image models. Auto shape: GPT Image 2 has none.
  assert.deepEqual(ids(describe('image', picture)), ['nano-banana-2', 'gpt-image-2'])
  assert.deepEqual(ids(describe('image', { ...picture, aspectRatio: 'auto' })), ['nano-banana-2'])
  // 40 s only PixVerse makes; a length left to the model PixVerse does not take.
  const video = { requestId: 'v', prompt: '马在草原上奔跑', outputPath: 'run.mp4', mode: 'text' as const }
  assert.deepEqual(ids(describe('video', { ...video, durationSeconds: 40 })), ['pixverse-v7'])
  assert.equal(ids(describe('video', { ...video, durationSeconds: -1 })).includes('pixverse-v7'), false)
  assert.equal(ids(describe('video', { ...video, durationSeconds: 8 })).includes('seedance-2.0'), true)
  // Only offered models, and a size kept where it fits.
  assert.deepEqual(modelsFor('image', describe('image', picture).jobs, ['gpt-image-2']).map(m => m.id), ['gpt-image-2'])
  assert.deepEqual(sizesFor('gpt-image-2', 'image', describe('image', picture).jobs), ['1K', '2K', '4K'])
  assert.equal(sizeAfterSwitch('gpt-image-2', 'image', describe('image', picture).jobs, '512'), '1K')
})

test('a shot plan is shown as its pictures and videos, priced shot by shot', () => {
  const plan = { requestId: 'board', shots: [
    { image: { prompt: '开场', outputPath: 's1.png' }, video: { prompt: '镜头一', outputPath: 's1.mp4', durationSeconds: 5 } },
    { video: { prompt: '镜头二', outputPath: 's2.mp4', durationSeconds: 8, model: 'seedance-2.0' } },
  ] }
  const groups = describePlan(plan)
  assert.deepEqual(groups.map(g => [g.kind, g.count, g.mixed]), [['image', 1, undefined], ['video', 2, ['model', 'durationSeconds']]])
  assert.equal(groups[1].prompt, '1. 镜头一\n2. 镜头二')
  // The first shot's video refers to its new keyframe.
  assert.deepEqual(groups[1].jobs.map(j => [j.mode, j.referenceKinds]), [['reference', ['image']], ['text', []]])
  assert.deepEqual(groupCost(prices, groups[1]), { total: 5 * 32 + 8 * 80 })
  assert.deepEqual(groupCost(prices, { kind: 'image', jobs: [{ model: 'gpt-image-2', size: '1K', quality: 'high' }] }), { total: 96 })
  assert.deepEqual(groupCost(prices, describe('video', { ...clip, model: 'seedance-2.0', mode: 'reference', durationSeconds: -1 })), { rate: 80, per: 'second' })
  assert.equal(groupCost(undefined, groups[0]), undefined)
})

test('the model the user picked is what is sent; the prompt, shape and length stay the agent\'s', async () => {
  let answer: AgentAnswer = { approved: true, generation: [{ model: 'gpt-image-2', size: '2K', quality: 'high' }] }
  const asked: GenerationGroup[][] = []
  const c = new Confirmations(async groups => { asked.push(groups); return answer })
  const sent = await c.single('t', 'image', picture, false)
  assert.deepEqual(sent, { ...picture, model: 'gpt-image-2', imageSize: '2K', quality: 'high' })
  // Asking again with the same request: what was confirmed, without asking.
  assert.deepEqual(await c.single('t', 'image', picture, false), sent)
  assert.equal(asked.length, 1)
  // A pick that cannot make the job is refused, not sent.
  answer = { approved: true, generation: [{ model: 'gpt-image-2' }] }
  await assert.rejects(c.single('t', 'image', { ...picture, requestId: 'p2', aspectRatio: 'auto' }, false), /所选模型做不了这次生成，未提交，未扣费/)
  answer = { approved: true, generation: [{ model: 'nano-banana-2', size: '8K' }] }
  await assert.rejects(c.single('t', 'image', { ...picture, requestId: 'p3' }, false), /不支持 8K/)
  // Back to a model without tiers: the tier goes. A shot plan's pick applies to every shot, lengths kept.
  answer = { approved: true, generation: [null, { model: 'pixverse-v7', size: '480p' }] }
  const plan = { requestId: 'board', shots: [
    { image: { prompt: '开场', outputPath: 's1.png', model: 'gpt-image-2', quality: 'high' }, video: { prompt: '镜头一', outputPath: 's1.mp4', durationSeconds: 5 } },
    { video: { prompt: '镜头二', outputPath: 's2.mp4', durationSeconds: 8, model: 'seedance-2.0' } },
  ] }
  const planned = await c.plan('t', plan, false)
  assert.deepEqual(planned.shots.map(s => [s.video.model, s.video.resolution, s.video.durationSeconds]), [['pixverse-v7', '480p', 5], ['pixverse-v7', '480p', 8]])
  assert.deepEqual(planned.shots[0].image, plan.shots[0].image)
  answer = { approved: false }
  await assert.rejects(c.single('t', 'image', { ...picture, requestId: 'p4' }, false), /用户取消了这次生成，未提交，未扣费/)
  answer = { approved: true, allowForTurn: true }
  await c.single('t', 'image', { ...picture, requestId: 'p5' }, false)
  const before = asked.length
  await c.single('t', 'image', { ...picture, requestId: 'p6' }, false)
  await c.single('t', 'audio', { requestId: 'a1', prompt: '雨声', outputPath: 'rain.mp3' }, false)
  assert.equal(asked.length, before)
  assert.deepEqual(await new Confirmations().single('t', 'image', picture, false), picture, 'nobody to ask: as it was')
})

test('answers carry only a model, size and tier per group', () => {
  assert.equal(generationChoices([{ model: 'gpt-image-2', size: '2K', quality: 'high' }, null], 2), true)
  assert.equal(generationChoices([{ model: 'x' }, null], 1), false, 'more picks than groups')
  assert.equal(generationChoices([{ model: 'x', prompt: '改写' }], 1), false, 'the prompt is not the user\'s to change')
  assert.equal(generationChoices([{ model: 'x', durationSeconds: 9 }], 1), false, 'nor the length')
  assert.equal(generationChoices([{ size: '2K' }], 1), false, 'a pick names a model')
  assert.equal(generationChoices('model', 1), false)
})

test('the agent generates with the picked model once the user says yes, and nothing when they say no', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'confirm-')))
  const cwd = join(root, 'project')
  await fs.mkdir(cwd)
  const made: { model?: string; quality?: string }[] = []
  const provider: GenerationProvider = {
    capabilities: () => ({ image: true, video: true, references: true }),
    image: async (input) => { made.push(input as never); return { data: Buffer.from('png'), mime: 'image/png' } },
    video: async () => 'task', poll: async () => ({ state: 'running' }), download: async () => Buffer.from(''),
  }
  const media = new MediaService(join(root, 'state'), provider)
  await media.initialize()
  t.after(async () => { await media.dispose(); await fs.rm(root, { recursive: true, force: true }) })
  let asked = 0
  const bridge = media.bridge({ cwd, sessionId: 's', turnId: 't' }, undefined, {
    signal: new AbortController().signal, report: () => {},
    confirm: async (groups) => { asked++; assert.equal(groups[0].model, 'nano-banana-2'); return { approved: true, generation: [{ model: 'gpt-image-2', size: '1K', quality: 'low' }] } },
  })
  const first = await bridge.call('media_generate_image', picture)
  assert.equal(first.success, true, first.text)
  await media.settle()
  assert.deepEqual(made.map(i => [i.model, i.quality]), [['gpt-image-2', 'low']])
  const again = await bridge.call('media_generate_image', picture)
  assert.equal(JSON.parse(again.text).jobId, JSON.parse(first.text).jobId)
  assert.equal(asked, 1)
  const declined = media.bridge({ cwd, sessionId: 's', turnId: 'u' }, undefined, { signal: new AbortController().signal, report: () => {}, confirm: async () => ({ approved: false }) })
  const refused = await declined.call('media_generate_image', { ...picture, requestId: 'p9', outputPath: 'other.png' })
  assert.equal(refused.success, false)
  assert.equal(JSON.parse(refused.text).error, '用户取消了这次生成，未提交，未扣费。')
  assert.equal(made.length, 1)
})
