import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentService } from '../src/main/agents/service.ts'
import { askReply, asyncQuestions, type AgentSession, type AgentSink } from '../src/core/agent.ts'

// As Codex sent them when it asked before generating a picture.
const codex = [
  { title: '生成前需要你选一个图片模型，按 1K 单张计价。', options: ['GPT Image 2（推荐）擅长多人互动和餐桌细节，中等画质 25 积分', 'Nano Banana 2 擅长暖光和生活抓拍，30 积分'] },
  { title: '喜欢哪种画风？', options: ['温暖写实的家庭照片', '喜庆的手绘年画'] },
  { title: '图片用哪种构图？' },
]

test('Codex\'s questions become question card steps, the suggested option marked with what it means', () => {
  const questions = asyncQuestions(codex)
  assert.deepEqual(questions[0], { id: 'q0', question: '生成前需要你选一个图片模型，按 1K 单张计价。', other: true, options: [
    { label: 'GPT Image 2', recommended: true, description: '擅长多人互动和餐桌细节，中等画质 25 积分' },
    { label: 'Nano Banana 2', description: '擅长暖光和生活抓拍，30 积分' },
  ] })
  assert.deepEqual(questions[1].options?.map(o => o.label), ['温暖写实的家庭照片', '喜庆的手绘年画'])
  // Only a Latin name followed by Chinese is split; Chinese options and shapes stay whole.
  assert.deepEqual(asyncQuestions([{ title: 't', options: ['横版 16:9，拍全一家人', 'GPT Image 2', '写实 风格'] }])[0].options?.map(o => [o.label, o.description]),
    [['横版 16:9，拍全一家人', undefined], ['GPT Image 2', undefined], ['写实 风格', undefined]])
  assert.deepEqual(questions[2], { id: 'q2', question: '图片用哪种构图？', other: true }, 'no options: the user writes the answer')
  assert.deepEqual(asyncQuestions(null), [])
  assert.deepEqual(asyncQuestions([{ options: ['x'] }, 'y']), [], 'a question needs a title')
  assert.equal(askReply(questions, { q0: ['GPT Image 2'], q1: ['温暖写实的家庭照片'], q2: ['横版 16:9'] }),
    '生成前需要你选一个图片模型，按 1K 单张计价。：GPT Image 2\n喜欢哪种画风？：温暖写实的家庭照片\n图片用哪种构图？：横版 16:9')
})

test('answering a reply\'s questions keeps them as answered and sends the answers as the next message', async t => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'cfb-ask-')))
  const work = join(root, 'work')
  await fs.mkdir(work)
  const prompts: string[] = []
  const run = async (_path: string, _session: AgentSession, prompt: string, sink: AgentSink) => {
    prompts.push(prompt)
    if (prompts.length === 1) sink.message('reply', '生成前需要你选一个图片模型。', false, asyncQuestions(codex.slice(0, 2)))
    else sink.message('done', '好的，开始生成。')
  }
  const service = new AgentService({ directory: join(root, 'store'), currentRoot: () => work, emit: () => {},
    detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }], runners: { codex: run, claude: run } })
  t.after(async () => { await service.dispose(); await fs.rm(root, { recursive: true, force: true }) })
  await service.initialize()
  const session = await service.create('codex', work)
  await service.send({ sessionId: session.id, text: '生成一张年夜饭的图', references: [] })
  const asked = () => session.messages.find(m => m.ask?.length)
  for (let i = 0; i < 200 && (!asked() || session.status === 'running'); i++) await new Promise(r => setTimeout(r, 10))
  const message = asked()!
  assert.equal(message.ask?.length, 2)
  await assert.rejects(service.answerAsk(session.id, message.id, { q0: ['GPT Image 2'] }), /请回答每一个问题/)
  await service.answerAsk(session.id, message.id, { q0: ['GPT Image 2'], q1: ['温暖写实的家庭照片'] })
  assert.deepEqual(message.answered?.questions.map(q => q.answer), [['GPT Image 2'], ['温暖写实的家庭照片']])
  assert.equal(message.answered?.title, 'Codex 的提问')
  for (let i = 0; i < 200 && prompts.length < 2; i++) await new Promise(r => setTimeout(r, 10))
  assert.match(prompts[1], /生成前需要你选一个图片模型，按 1K 单张计价。：GPT Image 2\n喜欢哪种画风？：温暖写实的家庭照片/)
  await assert.rejects(service.answerAsk(session.id, message.id, null), /已经回答过了/)
})
