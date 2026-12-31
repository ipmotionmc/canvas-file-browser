import test from 'node:test'
import assert from 'node:assert/strict'
import { answeredQuestions, answeredText, type AgentRequest } from '../src/core/agent.ts'

const request: Pick<AgentRequest, 'kind' | 'title' | 'questions' | 'purpose'> = { kind: 'question', title: 'Claude Code 需要补充信息', questions: [
  { id: '0', header: '模型', question: '用哪个模型？', options: [{ label: 'Nano Banana 2', recommended: true }, { label: 'GPT Image 2' }] },
  { id: '1', header: '画幅', question: '用什么画幅？', other: true },
  { id: '2', question: '密钥', secret: true },
] }

test('the conversation keeps what was asked and what was answered, never a secret', () => {
  const answered = answeredQuestions(request, { approved: true, answers: { 0: ['GPT Image 2'], 1: ['竖版 9:16'], 2: ['sk-123'] } })
  assert.deepEqual(answered, { title: 'Claude Code 需要补充信息', questions: [
    { question: '用哪个模型？', header: '模型', answer: ['GPT Image 2'] },
    { question: '用什么画幅？', header: '画幅', answer: ['竖版 9:16'] },
    { question: '密钥', answer: ['••••••'] },
  ] })
  assert.equal(answeredText(answered!), '问：用哪个模型？\n答：GPT Image 2\n问：用什么画幅？\n答：竖版 9:16\n问：密钥\n答：••••••')
})

test('a skipped card is kept as skipped; an approval is no question', () => {
  const skipped = answeredQuestions({ ...request, purpose: 'generation' }, { approved: false })
  assert.equal(skipped?.skipped, true)
  assert.equal(skipped?.purpose, 'generation')
  assert.deepEqual(skipped?.questions.map(q => q.answer), [[], [], []])
  assert.match(answeredText(skipped!), /答：（跳过）/)
  assert.equal(answeredQuestions({ kind: 'approval', title: '运行命令' }, { approved: true }), undefined)
})
