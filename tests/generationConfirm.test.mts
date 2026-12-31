import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentAnswer, GenerationGroup } from '../src/core/agent.ts'
import { apply, applyPlan, Confirmations, describe, describePlan } from '../src/main/media/confirm.ts'
import { MediaError } from '../src/main/media/files.ts'
import { MediaService } from '../src/main/media/service.ts'
import type { GenerationProvider } from '../src/main/media/providers/contracts.ts'
import { generationEdits } from '../src/main/agents/service.ts'

const picture = { requestId: 'p1', prompt: '白鹭', outputPath: 'egret.png' }
const clip = { requestId: 'v1', prompt: '推近', outputPath: 'egret.mp4', mode: 'frames' as const, references: ['first.png'], durationSeconds: 5, model: 'pixverse-v7' }

test('the user is shown every setting as it will be sent', () => {
  assert.deepEqual(describe('image', picture), { kind: 'image', count: 1, prompt: '白鹭', references: [], outputPath: 'egret.png', model: 'nano-banana-2', aspectRatio: '16:9', size: '1K', quality: undefined })
  assert.equal(describe('image', { ...picture, model: 'gpt-image-2' }).quality, 'medium')
  // PixVerse keeps the first frame's shape.
  assert.deepEqual(describe('video', clip), { kind: 'video', count: 1, prompt: '推近', references: ['first.png'], outputPath: 'egret.mp4', model: 'pixverse-v7', mode: 'frames', aspectRatio: 'auto', size: '720p', durationSeconds: 5, generateAudio: true })
})

test('what the user changed goes back into the request, and only what fits it', () => {
  const better = apply('image', picture, { model: 'gpt-image-2', quality: 'high', size: '2K' })
  assert.deepEqual(better, { ...picture, model: 'gpt-image-2', quality: 'high', imageSize: '2K' })
  // Back to a model without tiers: the tier goes.
  assert.equal('quality' in apply('image', better, { model: 'nano-banana-2' }), false)
  assert.deepEqual(apply('video', clip, { durationSeconds: 12, generateAudio: false, size: '1080p' }), { ...clip, durationSeconds: 12, generateAudio: false, resolution: '1080p' })
  // Settings of the other kind are ignored, values that break the schema refused.
  assert.equal('durationSeconds' in apply('image', picture, { durationSeconds: 9 }), false)
  assert.throws(() => apply('image', picture, { size: '16K' }), MediaError)
})

test('a request is confirmed once, and not again after "this turn"', async () => {
  const asked: GenerationGroup[][] = []
  let answer: AgentAnswer = { approved: true, generation: [{ model: 'gpt-image-2' }] }
  const c = new Confirmations(async groups => { asked.push(groups); return answer })
  const first = await c.single('t', 'image', picture, false)
  assert.equal(first.model, 'gpt-image-2')
  // The agent asking again with the same request gets what was confirmed, without asking.
  assert.deepEqual(await c.single('t', 'image', picture, false), first)
  assert.equal(asked.length, 1)
  // An already submitted request only fetches its job.
  assert.deepEqual(await c.single('t', 'image', { ...picture, requestId: 'p0' }, true), { ...picture, requestId: 'p0' })
  answer = { approved: false }
  await assert.rejects(c.single('t', 'image', { ...picture, requestId: 'p2' }, false), /用户取消了这次生成/)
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

test('a shot plan is confirmed as its pictures and videos, a change applying to every shot', () => {
  const plan = { requestId: 'board', shots: [
    { image: { prompt: '开场', outputPath: 's1.png' }, video: { prompt: '镜头一', outputPath: 's1.mp4', durationSeconds: 5 } },
    { video: { prompt: '镜头二', outputPath: 's2.mp4', durationSeconds: 8, model: 'seedance-2.0' } },
  ] }
  const groups = describePlan(plan)
  assert.deepEqual(groups.map(g => [g.kind, g.count, g.mixed]), [['image', 1, undefined], ['video', 2, ['model', 'durationSeconds']]])
  assert.equal(groups[1].prompt, '1. 镜头一\n2. 镜头二')
  const changed = applyPlan(plan, groups, [{ size: '2K' }, { model: 'pixverse-v7', size: '480p' }])
  assert.deepEqual(changed.shots.map(s => [s.video.model, s.video.resolution, s.video.durationSeconds]), [['pixverse-v7', '480p', 5], ['pixverse-v7', '480p', 8]])
  assert.equal(changed.shots[0].image?.imageSize, '2K')
  assert.deepEqual(applyPlan(plan, groups, undefined), plan)
})

test('answers to a confirmation hold only plain settings', () => {
  assert.equal(generationEdits([{ model: 'pixverse-v7', durationSeconds: 8, generateAudio: false }], 1), true)
  assert.equal(generationEdits([{ model: 'x' }, {}], 1), false, 'more edits than groups')
  assert.equal(generationEdits([{ prompt: '改写' }], 1), false, 'the prompt is not a setting')
  assert.equal(generationEdits([{ model: { nested: 1 } }], 1), false)
  assert.equal(generationEdits('model', 1), false)
})

test('the agent generates what the user confirmed', async (t) => {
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
    confirm: async (groups) => { asked++; assert.equal(groups[0].model, 'nano-banana-2'); return { approved: true, generation: [{ model: 'gpt-image-2', quality: 'low' }] } },
  })
  const first = await bridge.call('media_generate_image', picture)
  assert.equal(first.success, true, first.text)
  await media.settle()
  assert.deepEqual(made.map((i) => [(i as { model: string }).model, (i as { quality: string }).quality]), [['gpt-image-2', 'low']])
  // The agent repeating its call fetches the same job.
  const again = await bridge.call('media_generate_image', picture)
  assert.equal(JSON.parse(again.text).jobId, JSON.parse(first.text).jobId)
  assert.equal(asked, 1)
  const declined = media.bridge({ cwd, sessionId: 's', turnId: 'u' }, undefined, { signal: new AbortController().signal, report: () => {}, confirm: async () => ({ approved: false }) })
  const refused = await declined.call('media_generate_image', { ...picture, requestId: 'p9', outputPath: 'other.png' })
  assert.equal(refused.success, false)
  assert.match(JSON.parse(refused.text).error, /用户取消/)
  assert.equal(made.length, 1)
})
