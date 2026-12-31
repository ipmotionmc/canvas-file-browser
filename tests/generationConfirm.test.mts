import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentOption } from '../src/core/agent.ts'
import { CANCEL, CONFIRM, CONFIRM_TURN, PROMPT_OK, Confirmations, choiceAnswer, choiceQuestions, costAnswer, costQuestion, describe, describePlan, switched, type ConfirmAnswer, type GenerationGroup } from '../src/main/media/confirm.ts'
import { MediaService } from '../src/main/media/service.ts'
import { AgentService } from '../src/main/agents/service.ts'
import type { GenerationProvider } from '../src/main/media/providers/contracts.ts'

const picture = { requestId: 'p1', prompt: '一匹马', outputPath: 'horse.png' }
const prices = { 'nano-banana-2': { '1K': 30, '2K': 50 }, 'gpt-image-2': { '1K/medium': 25, '2K/medium': 96, '2K/high': 380 }, 'pixverse-v7': { '720p': 32 }, 'seedance-2.0': { '720p': 80 } }
const offered = ['nano-banana-2', 'gpt-image-2', 'seedance-2.0', 'pixverse-v7', 'seed-audio-1.5']

test('first the prompt, then the model: each a step of its own', () => {
  const { detail, questions } = choiceQuestions([describe('image', { ...picture, references: ['素材/马.jpg'] })], prices, offered)
  assert.equal(detail, '一匹马\n\n参考：素材/马.jpg')
  assert.deepEqual(questions.map(q => [q.id, q.header]), [['prompt', '提示词'], ['model:0', '模型']])
  const [prompt, model] = questions
  assert.deepEqual([prompt.question, prompt.options!.map(o => o.label), prompt.otherLabel, prompt.otherEnds], ['提示词这样写可以吗？', [PROMPT_OK], '改一改', true])
  // Each model with what it would cost here; the agent's choice is the suggestion.
  assert.deepEqual(model.options!.map(o => [o.label, o.value, !!o.recommended, o.description]),
    [['Nano Banana 2', 'nano-banana-2', true, '1K · 30 积分'], ['GPT Image 2', 'gpt-image-2', false, '1K · 中质量 · 25 积分']])
})

test('only models that can make it are offered; with one, there is no model step', () => {
  // An auto shape: GPT Image 2 has none, so only Nano Banana 2 is left and nothing is asked.
  assert.deepEqual(choiceQuestions([describe('image', { ...picture, aspectRatio: 'auto' })], prices, offered).questions.map(q => q.id), ['prompt'])
  // 40 seconds only PixVerse makes.
  const long = describe('video', { requestId: 'v', prompt: '奔跑', outputPath: 'run.mp4', mode: 'text', durationSeconds: 40, model: 'pixverse-v7' })
  assert.deepEqual(choiceQuestions([long], prices, offered).questions.map(q => q.id), ['prompt'])
  // A plan asks for its pictures' and its videos' models apart.
  const plan = describePlan({ requestId: 'p', shots: [{ image: { prompt: '开场', outputPath: 'k.png' }, video: { prompt: '镜头一', outputPath: 's.mp4', durationSeconds: 5 } }] })
  const q = choiceQuestions(plan, prices, offered)
  assert.deepEqual(q.questions.map(x => x.header), ['提示词', '图片模型', '视频模型'])
  assert.equal(q.detail, '图片：\n开场\n\n视频：\n镜头一')
})

test('with the prompt step turned off, the card asks only the model, and nothing when there is one model', () => {
  const off = choiceQuestions([describe('image', picture)], prices, offered, false)
  assert.deepEqual([off.detail, off.questions.map(q => q.id)], ['', ['model:0']])
  assert.deepEqual(choiceQuestions([describe('image', { ...picture, aspectRatio: 'auto' })], prices, offered, false).questions, [])
  assert.deepEqual(choiceAnswer(true, undefined, [describe('image', picture)]), { approved: true, models: [undefined] }, 'straight on to the cost')
})

test('the prompt step is on until the user turns it off, and stays off after a restart', async t => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'confirm-pref-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const make = async () => {
    const service = new AgentService({ directory: join(root, 'app'), currentRoot: () => undefined, emit: () => {}, detect: async () => [] })
    await service.initialize()
    return service
  }
  const first = await make()
  assert.equal(first.promptConfirmation(), true)
  await first.setAutoApprove(true)
  await first.setPromptConfirmation(false)
  await assert.rejects(first.setPromptConfirmation('no' as never), /无效的设置/)
  await first.dispose()
  const again = await make()
  t.after(() => again.dispose())
  assert.equal(again.promptConfirmation(), false)
  assert.equal(again.snapshot().autoApprove, true, 'the other preferences are kept')
})

test('what the first card means: the prompt changed, or the models picked', () => {
  const groups = [describe('image', picture)]
  assert.deepEqual(choiceAnswer(true, { prompt: ['马换成白马'] }, groups), { approved: false, note: '马换成白马' })
  assert.deepEqual(choiceAnswer(true, { prompt: [PROMPT_OK], 'model:0': ['gpt-image-2'] }, groups), { approved: true, models: ['gpt-image-2'] })
  assert.deepEqual(choiceAnswer(true, { prompt: [PROMPT_OK] }, groups), { approved: true, models: [undefined] })
  assert.deepEqual(choiceAnswer(false, undefined, groups), { approved: false })
})

test('the cost is asked last, for the model picked, with the balance before and after', () => {
  const chosen = switched(describe('image', { ...picture, imageSize: '2K' }), 'gpt-image-2')
  assert.deepEqual([chosen.model, chosen.size, chosen.quality], ['gpt-image-2', '2K', 'medium'])
  const q = costQuestion([chosen], prices, 1200)
  assert.equal(q.header, '扣费')
  assert.equal(q.question, '将扣 96 积分，余额 1,200 → 1,104 积分。确认生成吗？')
  assert.equal(q.options![0].description, '图片 1 张 · GPT Image 2 · 2K · 中质量 · 16:9（96 积分）')
  const short = costQuestion([chosen], prices, 50)
  assert.equal(short.question, '将扣 96 积分，余额只有 50 积分，不够这次生成。')
  assert.deepEqual(short.options!.map(o => [o.label, !!o.recommended]), [[CONFIRM, false], [CONFIRM_TURN, false], [CANCEL, true]])
  assert.equal(costQuestion([chosen], prices).question, '将扣 96 积分，确认生成吗？')
  assert.equal(costQuestion([chosen], undefined, 1200).question, '确认生成吗？')
  const track = describe('audio', { requestId: 'a', prompt: '钢琴配乐', outputPath: 'music.mp3' })
  assert.equal(costQuestion([track], { 'seed-audio-1.5': { text: 150 } }, 2000).options![0].description, '音频 1 段 · Seed Audio 1.5（150 积分/分钟，按实际时长，最长 6 分钟，最多 900 积分）')
  assert.deepEqual(costAnswer(true, [CONFIRM]), { approved: true })
  assert.deepEqual(costAnswer(true, [CONFIRM_TURN]), { approved: true, allowForTurn: true })
  assert.deepEqual(costAnswer(true, [CANCEL]), { approved: false })
})

test('the model picked is what is sent, at the size and tier it takes; the prompt, shape and length stay the agent\'s', async () => {
  let answer: ConfirmAnswer = { approved: true, models: ['gpt-image-2'] }
  const asked: GenerationGroup[][] = []
  const c = new Confirmations(async groups => { asked.push(groups); return answer })
  const sent = await c.single('t', 'image', { ...picture, imageSize: '512' }, false)
  assert.deepEqual(sent, { ...picture, model: 'gpt-image-2', imageSize: '1K', quality: 'medium' }, '512 is not a GPT Image 2 size: the usual 1K')
  assert.deepEqual(await c.single('t', 'image', { ...picture, imageSize: '512' }, false), sent, 'asked again: what was confirmed')
  assert.equal(asked.length, 1)
  answer = { approved: true, models: ['gpt-image-2'] }
  await assert.rejects(c.single('t', 'image', { ...picture, requestId: 'p2', aspectRatio: 'auto' }, false), /所选模型做不了这次生成/)
  answer = { approved: true, models: [undefined, 'pixverse-v7'] }
  const plan = { requestId: 'board', shots: [{ image: { prompt: '开场', outputPath: 's1.png' }, video: { prompt: '镜头一', outputPath: 's1.mp4', durationSeconds: 5 } },
    { video: { prompt: '镜头二', outputPath: 's2.mp4', durationSeconds: 8, model: 'seedance-2.0' } }] }
  const planned = await c.plan('t', plan, false)
  assert.deepEqual(planned.shots.map(s => [s.video.model, s.video.durationSeconds]), [['pixverse-v7', 5], ['pixverse-v7', 8]])
  assert.deepEqual(planned.shots[0].image, plan.shots[0].image)
  answer = { approved: false, note: '换成竖版' }
  await assert.rejects(c.single('t', 'image', { ...picture, requestId: 'p3' }, false), /用户取消了这次生成，未提交，未扣费。用户说：「换成竖版」/)
  answer = { approved: true, allowForTurn: true }
  await c.single('t', 'image', { ...picture, requestId: 'p4' }, false)
  const before = asked.length
  await c.single('t', 'audio', { requestId: 'a1', prompt: '雨声', outputPath: 'rain.mp3' }, false)
  assert.equal(asked.length, before, 'after "this turn" nothing is asked')
  await new Confirmations(async groups => { asked.push(groups); return { approved: true } }).single('u', 'audio', { requestId: 'a2', prompt: '雨声', outputPath: 'rain.mp3' }, false)
  assert.equal(asked.length, before + 1, 'audio costs credits too, so it is asked about')
})

test('Claude Code\'s suggested option is shown as recommended, with what each option means', () => {
  assert.deepEqual(agentOption({ label: 'GPT Image 2 (Recommended)', description: '细节好，96 积分' }), { label: 'GPT Image 2', description: '细节好，96 积分', recommended: true })
  assert.deepEqual(agentOption({ label: '水墨（推荐）' }), { label: '水墨', recommended: true })
  assert.equal(agentOption({ description: 'no label' }), undefined)
})

test('the agent generates once the user says yes, and nothing when they say no', async (t) => {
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
  const bridge = media.bridge({ cwd, sessionId: 's', turnId: 't' }, undefined, { signal: new AbortController().signal, report: () => {}, confirm: async () => ({ approved: true }) })
  const first = await bridge.call('media_generate_image', picture)
  assert.equal(first.success, true, first.text)
  await media.settle()
  assert.equal(made.length, 1)
  const declined = media.bridge({ cwd, sessionId: 's', turnId: 'u' }, undefined, { signal: new AbortController().signal, report: () => {}, confirm: async () => ({ approved: false }) })
  const refused = await declined.call('media_generate_image', { ...picture, requestId: 'p9', outputPath: 'other.png' })
  assert.equal(JSON.parse(refused.text).error, '用户取消了这次生成，未提交，未扣费。')
  assert.equal(made.length, 1)
})
