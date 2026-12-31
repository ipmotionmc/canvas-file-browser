import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentOption } from '../src/core/agent.ts'
import { CANCEL, CONFIRM, CONFIRM_TURN, Confirmations, confirmAnswer, confirmQuestion, describe, describePlan, type ConfirmAnswer, type GenerationGroup } from '../src/main/media/confirm.ts'
import { MediaService } from '../src/main/media/service.ts'
import type { GenerationProvider } from '../src/main/media/providers/contracts.ts'

const picture = { requestId: 'p1', prompt: '一匹马', outputPath: 'horse.png' }
const prices = { 'nano-banana-2': { '1K': 30, '2K': 50 }, 'gpt-image-2': { '2K/high': 380 }, 'pixverse-v7': { '720p': 32 }, 'seedance-2.0': { '720p': 80 } }

test('before paying, the user is asked with the same question card agents use: what it is, what it costs', () => {
  const { question, detail } = confirmQuestion([describe('image', { ...picture, model: 'gpt-image-2', imageSize: '2K', quality: 'high' })], prices)
  assert.equal(question.question, '将扣 380 积分，确认生成吗？')
  assert.equal(question.header, '确认生成')
  assert.deepEqual(question.options!.map(o => [o.label, !!o.recommended]), [[CONFIRM, true], [CONFIRM_TURN, false], [CANCEL, false]])
  assert.equal(question.options![0].description, '图片 1 张 · GPT Image 2 · 2K · 高质量 · 16:9（380 积分）')
  assert.equal(question.other, true, 'the user may say what they want instead')
  assert.equal(detail, '一匹马')
  // A plan is priced shot by shot; a length left to the model is charged as made; no prices, no figure.
  const plan = describePlan({ requestId: 'board', shots: [
    { image: { prompt: '开场', outputPath: 's1.png' }, video: { prompt: '镜头一', outputPath: 's1.mp4', durationSeconds: 5, model: 'pixverse-v7' } },
    { video: { prompt: '镜头二', outputPath: 's2.mp4', durationSeconds: 8, model: 'pixverse-v7' } },
  ] })
  const planned = confirmQuestion(plan, prices).question
  assert.equal(planned.question, `将扣 ${30 + 13 * 32} 积分，确认生成吗？`)
  assert.match(planned.options![0].description!, /视频 2 段 · PixVerse V7 · 720p · 16:9 · 共 13 秒 · 含声音（416 积分）/)
  const auto = describe('video', { requestId: 'v', prompt: '跑', outputPath: 'run.mp4', mode: 'text', durationSeconds: -1, model: 'seedance-2.0' })
  assert.equal(confirmQuestion([auto], prices).question.question, '按实际时长扣积分，确认生成吗？')
  assert.equal(confirmQuestion([describe('image', picture)], undefined).question.question, '确认生成吗？')
})

test('what the answer means: yes, yes for the turn, no, or the user\'s own words passed on', () => {
  assert.deepEqual(confirmAnswer(true, [CONFIRM]), { approved: true })
  assert.deepEqual(confirmAnswer(true, [CONFIRM_TURN]), { approved: true, allowForTurn: true })
  assert.deepEqual(confirmAnswer(true, [CANCEL]), { approved: false })
  assert.deepEqual(confirmAnswer(false, undefined), { approved: false })
  assert.deepEqual(confirmAnswer(true, ['换成 GPT Image 2 高质量']), { approved: false, note: '换成 GPT Image 2 高质量' })
})

test('Claude Code\'s suggested option is shown as recommended, with what each option means', () => {
  assert.deepEqual(agentOption({ label: 'GPT Image 2 (Recommended)', description: '细节好，96 积分' }), { label: 'GPT Image 2', description: '细节好，96 积分', recommended: true })
  assert.deepEqual(agentOption({ label: '水墨（推荐）' }), { label: '水墨', recommended: true })
  assert.deepEqual(agentOption({ label: '16:9', preview: '┌──────┐' }), { label: '16:9', preview: '┌──────┐' })
  assert.deepEqual(agentOption('写实'), { label: '写实' })
  assert.equal(agentOption({ description: 'no label' }), undefined)
})

test('a request is asked about once, and not again after "this turn"', async () => {
  const asked: GenerationGroup[][] = []
  let answer: ConfirmAnswer = { approved: true }
  const c = new Confirmations(async groups => { asked.push(groups); return answer })
  assert.deepEqual(await c.single('t', 'image', picture, false), picture, 'what the agent asked for is what is sent')
  await c.single('t', 'image', picture, false)
  await c.single('t', 'image', { ...picture, requestId: 'p0' }, true)
  assert.equal(asked.length, 1)
  answer = { approved: false, note: '换成竖版' }
  await assert.rejects(c.single('t', 'image', { ...picture, requestId: 'p2' }, false), /用户取消了这次生成，未提交，未扣费。用户说：「换成竖版」/)
  answer = { approved: true, allowForTurn: true }
  await c.single('t', 'image', { ...picture, requestId: 'p3' }, false)
  await c.single('t', 'image', { ...picture, requestId: 'p4' }, false)
  await c.single('t', 'audio', { requestId: 'a1', prompt: '雨声', outputPath: 'rain.mp3' }, false)
  assert.equal(asked.length, 3, 'audio after "this turn" is not asked either')
  await c.single('u', 'audio', { requestId: 'a2', prompt: '雨声', outputPath: 'rain.mp3' }, false)
  assert.equal(asked.length, 4, 'audio costs credits too, so it is asked about')
  assert.deepEqual(await new Confirmations().single('t', 'image', picture, false), picture, 'nobody to ask: as it was')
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
  let asked = 0
  const bridge = media.bridge({ cwd, sessionId: 's', turnId: 't' }, undefined, {
    signal: new AbortController().signal, report: () => {}, confirm: async (groups) => { asked++; assert.equal(groups[0].model, 'nano-banana-2'); return { approved: true } },
  })
  const first = await bridge.call('media_generate_image', picture)
  assert.equal(first.success, true, first.text)
  await media.settle()
  assert.equal(made.length, 1)
  const again = await bridge.call('media_generate_image', picture)
  assert.equal(JSON.parse(again.text).jobId, JSON.parse(first.text).jobId)
  assert.equal(asked, 1)
  const declined = media.bridge({ cwd, sessionId: 's', turnId: 'u' }, undefined, { signal: new AbortController().signal, report: () => {}, confirm: async () => ({ approved: false }) })
  const refused = await declined.call('media_generate_image', { ...picture, requestId: 'p9', outputPath: 'other.png' })
  assert.equal(refused.success, false)
  assert.equal(JSON.parse(refused.text).error, '用户取消了这次生成，未提交，未扣费。')
  assert.equal(made.length, 1)
})

test('the question tells the balance before and after, and says so when it is not enough', () => {
  const picture = describe('image', { requestId: 'b', prompt: '一匹马', outputPath: 'horse.png', model: 'gpt-image-2', imageSize: '2K', quality: 'high' })
  assert.equal(confirmQuestion([picture], prices, 1200).question.question, '将扣 380 积分，余额 1,200 → 820 积分。确认生成吗？')
  const short = confirmQuestion([picture], prices, 100).question
  assert.equal(short.question, '将扣 380 积分，余额只有 100 积分，不够这次生成。')
  assert.deepEqual(short.options!.map(o => [o.label, !!o.recommended]), [[CONFIRM, false], [CONFIRM_TURN, false], [CANCEL, true]])
  assert.equal(confirmQuestion([picture], prices).question.question, '将扣 380 积分，确认生成吗？', 'unknown balance: not told')
  assert.equal(confirmQuestion([picture], undefined, 1200).question.question, '确认生成吗？', 'no prices: the balance does not matter')
})

test('a track is asked about with its rate per minute and the most it can cost', () => {
  const track = describe('audio', { requestId: 'a', prompt: '轻柔的钢琴配乐，一分钟', outputPath: 'music.mp3' })
  const q = confirmQuestion([track], { 'seed-audio-1.5': { text: 150, video: 900 } }, 2000).question
  assert.equal(q.question, '按实际时长扣积分，当前余额 2,000 积分，确认生成吗？')
  assert.equal(q.options![0].description, '音频 1 段 · Seed Audio 1.5（150 积分/分钟，按实际时长，最长 6 分钟，最多 900 积分）')
})

test('the prompt is shown whole, and changing it is a choice of its own', () => {
  const long = '一匹马在草原上奔跑，'.repeat(100)
  const { detail, question } = confirmQuestion([describe('image', { requestId: 'l', prompt: long, outputPath: 'horse.png', references: ['素材/马.jpg'] })], prices)
  assert.equal(detail, long + '\n\n参考：素材/马.jpg', 'nothing of the prompt is cut')
  assert.deepEqual([question.other, question.otherLabel, question.otherPlaceholder], [true, '改一改', '比如：马换成白马，背景改成雪地'])
  const plan = describePlan({ requestId: 'p', shots: [{ image: { prompt: '开场', outputPath: 'k.png' }, video: { prompt: '镜头一', outputPath: 's.mp4', durationSeconds: 5 } }] })
  assert.equal(confirmQuestion(plan, prices).detail, '图片：\n开场\n\n视频：\n镜头一')
})
