import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentOption } from '../src/core/agent.ts'
import { ASK_PROMPT, DEFAULT_MEDIA_PREFERENCES, mediaPreferences, MEDIA_PREFERENCES_MAX } from '../src/core/mediaPreferences.ts'
import { descriptions, MEDIA_INSTRUCTIONS } from '../src/main/media/contracts.ts'
import { MediaService } from '../src/main/media/service.ts'
import { AgentService } from '../src/main/agents/service.ts'
import type { GenerationProvider } from '../src/main/media/providers/contracts.ts'

const scratch = async (t: { after(f: () => unknown): void }) => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'media-wishes-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return root
}
const agent = async (directory: string) => {
  const service = new AgentService({ directory, currentRoot: () => undefined, emit: () => {}, detect: async () => [] })
  await service.initialize()
  return service
}

test('what the user wrote about generating is kept, and the default is one step away', async t => {
  const root = await scratch(t), first = await agent(join(root, 'app'))
  assert.equal(first.mediaPreferences(), null, 'the default until changed')
  await first.setAutoApprove(true)
  await first.setMediaPreferences('图片默认用 GPT Image 2')
  await assert.rejects(first.setMediaPreferences('长'.repeat(MEDIA_PREFERENCES_MAX + 1)), /无效的设置/)
  await first.dispose()
  const again = await agent(join(root, 'app'))
  t.after(() => again.dispose())
  assert.equal(again.mediaPreferences(), '图片默认用 GPT Image 2')
  assert.equal(again.snapshot().autoApprove, true, 'the other preferences are kept')
  await again.setMediaPreferences('')
  assert.equal(again.mediaPreferences(), '', 'emptied is not the default')
  await again.setMediaPreferences(null)
  assert.equal(again.mediaPreferences(), null)
})

test('whoever had turned off seeing the prompt is still not shown it, and is asked about the rest', async t => {
  const root = await scratch(t)
  await fs.writeFile(join(root, 'agent-preferences.json'), JSON.stringify({ confirmPrompt: false }))
  const service = await agent(root)
  t.after(() => service.dispose())
  const text = service.mediaPreferences()!
  assert.ok(!text.includes(ASK_PROMPT))
  assert.equal(text.split('\n').length, DEFAULT_MEDIA_PREFERENCES.split('\n').length - 1)
  assert.match(text, /先问我用哪个[\s\S]*要扣多少积分/)
})

test('agents are told that they are the ones to ask, whatever an older tool description says', () => {
  assert.match(MEDIA_INSTRUCTIONS, /客户端不会再弹出确认，调用生成工具就直接提交并扣积分/)
  assert.match(MEDIA_INSTRUCTIONS, /工具说明里如果写着客户端会请用户确认提示词或扣费，那已不适用/)
  for (const name of ['media_generate_image', 'media_generate_video', 'media_generate_audio', 'media_sequence'] as const) assert.match(descriptions[name], /spends the user's credits; the client asks nothing/)
  assert.match(mediaPreferences(' 每次都先问我用哪个模型 '), /以偏好为准[\s\S]*<生成偏好>\n每次都先问我用哪个模型\n<\/生成偏好>$/)
  assert.equal(mediaPreferences(' \n'), '')
})

test('a call generates at once, and capabilities tell the prices and what is left', async t => {
  const root = await scratch(t), cwd = join(root, 'project')
  await fs.mkdir(cwd)
  const made: unknown[] = [], prices = { 'nano-banana-2': { '1K': 30 } }
  let paid = true
  const provider: GenerationProvider = {
    capabilities: () => ({ image: true, video: true, references: true, ...(paid && { prices }) }),
    image: async input => { made.push(input); return { data: Buffer.from('png'), mime: 'image/png' } },
    video: async () => 'task', poll: async () => ({ state: 'running' }), download: async () => Buffer.from(''),
  }
  const media = new MediaService(join(root, 'state'), provider)
  await media.initialize()
  t.after(() => media.dispose())
  const bridge = media.bridge({ cwd, sessionId: 's', turnId: 't' }, undefined, { signal: new AbortController().signal, report: () => {}, balance: async () => 1200 })
  const told = async () => JSON.parse((await bridge.call('media_capabilities', {})).text)
  const caps = await told()
  assert.deepEqual([caps.prices, caps.balance], [prices, 1200])
  paid = false
  assert.equal((await told()).balance, undefined, 'credits mean nothing where they are not what pays')
  const result = await bridge.call('media_generate_image', { requestId: 'p1', prompt: '一匹马', outputPath: 'horse.png' })
  assert.equal(result.success, true, result.text)
  await media.settle()
  assert.equal(made.length, 1)
})

test('Claude Code\'s suggested option is shown as recommended, with what each option means', () => {
  assert.deepEqual(agentOption({ label: 'GPT Image 2 (Recommended)', description: '细节好，96 积分' }), { label: 'GPT Image 2', description: '细节好，96 积分', recommended: true })
  assert.deepEqual(agentOption({ label: '水墨（推荐）' }), { label: '水墨', recommended: true })
  assert.equal(agentOption({ description: 'no label' }), undefined)
})
