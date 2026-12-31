import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentOption } from '../src/core/agent.ts'
import { CANCEL, CONFIRM, CONFIRM_TURN, PROMPT_OK, Confirmations, costAnswer, costQuestion, describe, describePlan, promptAnswer, promptQuestion, type ConfirmAnswer, type GenerationGroup } from '../src/main/media/confirm.ts'
import { descriptions } from '../src/main/media/contracts.ts'
import { mediaPreferences, MEDIA_PREFERENCES_MAX } from '../src/core/mediaPreferences.ts'
import { MediaService } from '../src/main/media/service.ts'
import { AgentService } from '../src/main/agents/service.ts'
import type { GenerationProvider } from '../src/main/media/providers/contracts.ts'

const picture = { requestId: 'p1', prompt: '一匹马', outputPath: 'horse.png' }
const prices = { 'nano-banana-2': { '1K': 30, '2K': 50 }, 'gpt-image-2': { '1K/medium': 25, '2K/medium': 96, '2K/high': 380 }, 'pixverse-v7': { '720p': 32 }, 'seedance-2.0': { '720p': 80 } }

test('the prompt is asked about, and the model is not: that is settled between the user and the agent', () => {
  const { detail, question } = promptQuestion([describe('image', { ...picture, references: ['素材/马.jpg'] })])
  assert.equal(detail, '一匹马\n\n参考：素材/马.jpg')
  assert.deepEqual([question.question, question.options!.map(o => o.label), question.otherLabel, question.otherEnds], ['提示词这样写可以吗？', [PROMPT_OK], '改一改', true])
  const plan = describePlan({ requestId: 'p', shots: [{ image: { prompt: '开场', outputPath: 'k.png' }, video: { prompt: '镜头一', outputPath: 's.mp4', durationSeconds: 5 } }] })
  assert.equal(promptQuestion(plan).detail, '图片：\n开场\n\n视频：\n镜头一')
  assert.equal(promptQuestion(plan).question.question, '这些提示词可以吗？')
  assert.deepEqual(promptAnswer(true, ['马换成白马']), { approved: false, note: '马换成白马' })
  assert.deepEqual(promptAnswer(true, [PROMPT_OK]), { approved: true })
  assert.deepEqual(promptAnswer(false, undefined), { approved: false })
  // Whether the agent asks follows the user's preferences, not the tools' descriptions, which Codex keeps for good.
  for (const name of ['media_generate_image', 'media_generate_video', 'media_sequence'] as const) assert.match(descriptions[name], /preferences for generating/)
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
  assert.equal(first.mediaPreferences(), null, 'the default until changed')
  await first.setMediaPreferences('图片默认用 GPT Image 2')
  await assert.rejects(first.setMediaPreferences('长'.repeat(MEDIA_PREFERENCES_MAX + 1)), /无效的设置/)
  await first.dispose()
  const again = await make()
  t.after(() => again.dispose())
  assert.equal(again.promptConfirmation(), false)
  assert.equal(again.mediaPreferences(), '图片默认用 GPT Image 2')
  await again.setMediaPreferences('')
  assert.equal(again.mediaPreferences(), '', 'emptied is not the default')
  await again.setMediaPreferences(null)
  assert.equal(again.mediaPreferences(), null)
  assert.equal(again.snapshot().autoApprove, true, 'the other preferences are kept')
})

test('preferences follow the fixed instructions, and there is nothing when the user emptied them', () => {
  assert.match(mediaPreferences(' 每次都先问我用哪个模型 '), /以偏好为准[\s\S]*<生成偏好>\n每次都先问我用哪个模型\n<\/生成偏好>$/)
  assert.equal(mediaPreferences(' \n'), '')
})

test('the cost is asked last, for the model the agent named, with the balance before and after', () => {
  const chosen = describe('image', { ...picture, imageSize: '2K', model: 'gpt-image-2' })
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

test('one request is asked about once, a refusal carries the user\'s words, and "this turn" covers the rest', async () => {
  let answer: ConfirmAnswer = { approved: true }
  const asked: GenerationGroup[][] = []
  const c = new Confirmations(async groups => { asked.push(groups); return answer })
  await c.single('t', 'image', picture, false)
  await c.single('t', 'image', picture, false)
  assert.equal(asked.length, 1, 'repeated by the agent: already confirmed')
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
