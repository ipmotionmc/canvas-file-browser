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

const picture = { requestId: 'p1', prompt: '白鹭', outputPath: 'egret.png' }
const clip = { requestId: 'v1', prompt: '推近', outputPath: 'egret.mp4', mode: 'frames' as const, references: ['first.png'], durationSeconds: 5, model: 'pixverse-v7' }
const prices = { 'nano-banana-2': { '1K': 30 }, 'gpt-image-2': { '2K/medium': 96 }, 'pixverse-v7': { '720p': 32 }, 'seedance-2.0': { '720p': 80 } }

test('the user is shown every setting as it will be sent, and what each job is charged for', () => {
  assert.deepEqual(describe('image', picture), { kind: 'image', count: 1, prompt: '白鹭', references: [], outputPath: 'egret.png', model: 'nano-banana-2',
    aspectRatio: '16:9', size: '1K', quality: undefined, works: [{ model: 'nano-banana-2', size: '1K' }] })
  const tiered = describe('image', { ...picture, model: 'gpt-image-2', imageSize: '2K' })
  assert.equal(tiered.quality, 'medium')
  assert.deepEqual(tiered.works, [{ model: 'gpt-image-2', size: '2K/medium' }])
  // PixVerse keeps the first frame's shape.
  assert.deepEqual(describe('video', clip), { kind: 'video', count: 1, prompt: '推近', references: ['first.png'], outputPath: 'egret.mp4', model: 'pixverse-v7', mode: 'frames',
    aspectRatio: 'auto', size: '720p', durationSeconds: 5, generateAudio: true, works: [{ model: 'pixverse-v7', size: '720p', seconds: 5 }] })
})

test('a shot plan is shown as its pictures and videos, priced shot by shot', () => {
  const plan = { requestId: 'board', shots: [
    { image: { prompt: '开场', outputPath: 's1.png' }, video: { prompt: '镜头一', outputPath: 's1.mp4', durationSeconds: 5 } },
    { video: { prompt: '镜头二', outputPath: 's2.mp4', durationSeconds: 8, model: 'seedance-2.0' } },
  ] }
  const groups = describePlan(plan)
  assert.deepEqual(groups.map(g => [g.kind, g.count, g.mixed]), [['image', 1, undefined], ['video', 2, ['model', 'durationSeconds']]])
  assert.equal(groups[1].prompt, '1. 镜头一\n2. 镜头二')
  // Each shot at its own model and length: 5 s of PixVerse and 8 s of Seedance, not twice the first.
  assert.deepEqual(groupCost(prices, groups[1]), { total: 5 * 32 + 8 * 80 })
  assert.deepEqual(groupCost(prices, groups[0]), { total: 30 })
  // A length left to the model is charged as made; a price the service does not name is not guessed.
  assert.deepEqual(groupCost(prices, describe('video', { ...clip, model: 'seedance-2.0', mode: 'reference', durationSeconds: -1 })), { rate: 80, per: 'second' })
  assert.equal(groupCost(undefined, groups[0]), undefined)
})

test('a request is confirmed once, and not again after "this turn"; what the agent asked for is what is sent', async () => {
  const asked: GenerationGroup[][] = []
  let answer: AgentAnswer = { approved: true }
  const c = new Confirmations(async groups => { asked.push(groups); return answer })
  assert.deepEqual(await c.single('t', 'image', picture, false), picture)
  // The agent asking again with the same request is not asked about twice.
  await c.single('t', 'image', picture, false)
  assert.equal(asked.length, 1)
  // An already submitted request only fetches its job.
  await c.single('t', 'image', { ...picture, requestId: 'p0' }, true)
  answer = { approved: false }
  await assert.rejects(c.single('t', 'image', { ...picture, requestId: 'p2' }, false), /用户取消了这次生成，未提交，未扣费/)
  answer = { approved: true, allowForTurn: true }
  await c.single('t', 'image', { ...picture, requestId: 'p3' }, false)
  await c.single('t', 'image', { ...picture, requestId: 'p4' }, false)
  assert.equal(asked.length, 3)
  // Another turn asks again; audio is never asked about.
  await c.single('u', 'image', { ...picture, requestId: 'p5' }, false)
  await c.single('u', 'audio', { requestId: 'a1', prompt: '雨声', outputPath: 'rain.mp3' }, false)
  assert.equal(asked.length, 4)
  assert.deepEqual(await new Confirmations().single('t', 'image', picture, false), picture, 'nobody to ask: as it was')
})

test('the agent generates what it asked for once the user says yes, and nothing when they say no', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'confirm-')))
  const cwd = join(root, 'project')
  await fs.mkdir(cwd)
  const made: unknown[] = []
  const provider: GenerationProvider = {
    capabilities: () => ({ image: true, video: true, references: true }),
    image: async (input) => { made.push(input); return { data: Buffer.from('png'), mime: 'image/png' } },
    video: async () => 'task', poll: async () => ({ state: 'running' }), download: async () => Buffer.from(''),
  }
  const media = new MediaService(join(root, 'state'), provider)
  await media.initialize()
  t.after(async () => { await media.dispose(); await fs.rm(root, { recursive: true, force: true }) })
  let asked = 0
  const bridge = media.bridge({ cwd, sessionId: 's', turnId: 't' }, undefined, {
    signal: new AbortController().signal, report: () => {},
    confirm: async (groups) => { asked++; assert.equal(groups[0].model, 'nano-banana-2'); return { approved: true } },
  })
  const first = await bridge.call('media_generate_image', picture)
  assert.equal(first.success, true, first.text)
  await media.settle()
  assert.equal(made.length, 1)
  // The agent repeating its call fetches the same job.
  const again = await bridge.call('media_generate_image', picture)
  assert.equal(JSON.parse(again.text).jobId, JSON.parse(first.text).jobId)
  assert.equal(asked, 1)
  const declined = media.bridge({ cwd, sessionId: 's', turnId: 'u' }, undefined, { signal: new AbortController().signal, report: () => {}, confirm: async () => ({ approved: false }) })
  const refused = await declined.call('media_generate_image', { ...picture, requestId: 'p9', outputPath: 'other.png' })
  assert.equal(refused.success, false)
  assert.equal(JSON.parse(refused.text).error, '用户取消了这次生成，未提交，未扣费。')
  assert.equal(made.length, 1)
})
