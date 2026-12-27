import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { plainTitle, type AgentSession, type AgentSink, type AgentProvider } from '../src/core/agent.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { cleanTitle } from '../src/main/agents/titles.ts'

async function until(fn: () => boolean) {
  for (let i = 0; i < 400; i++) { if (fn()) return; await wait(10) }
  assert.fail('Timed out')
}

async function setup(t: TestContext, provider: AgentProvider, turn: (sink: AgentSink, session: AgentSession) => void = () => {}) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-titles-')))
  const work = join(root, 'work')
  await fs.mkdir(work)
  const named: string[] = [], renamed: [string, string | undefined][] = []
  const runner = async (_: string, session: AgentSession, _prompt: string, sink: AgentSink) => {
    sink.sessionId('thread-1')
    sink.message('answer', '好的，我来剪辑')
    turn(sink, session)
  }
  const make = () => new AgentService({
    currentRoot: () => work, directory: join(root, 'app'), emit: () => {},
    detect: async () => [{ provider, executable: 'fake-' + provider, available: true }],
    runners: { codex: runner, claude: runner },
    titles: {
      name: async (executable, session) => { named.push(executable + ':' + session.providerSessionId); return '「婚前婚后反差剪辑」。' },
      rename: async (session, title, executable) => { renamed.push([session.provider + ':' + session.providerSessionId + ':' + title, executable]) },
    },
  })
  const service = make()
  await service.initialize()
  t.after(async () => { await service.dispose(); await fs.rm(root, { recursive: true, force: true }) })
  const session = await service.create(provider, work)
  const send = async (text: string) => {
    const runs = session.messages.filter(m => m.role === 'user').length
    await service.send({ sessionId: session.id, text, references: [] })
    await until(() => session.status === 'completed' && session.messages.filter(m => m.role === 'user').length > runs)
  }
  return { service, session, send, named, renamed, work, make }
}

test('a first message names the conversation in plain words until the agent names it', () => {
  assert.equal(plainTitle('把 @「素材/德云小娱记 – 婚前婚后的差别.mp4」\n剪成  30 秒'), '把 德云小娱记 – 婚前婚后的差别.mp4 剪成 30 秒')
  assert.equal([...plainTitle('长'.repeat(50))].length, 36)
  assert.equal(cleanTitle(' “长津湖战役沙盘推演”。\n'), '长津湖战役沙盘推演')
  assert.equal(cleanTitle(42), '')
})

test('a name Claude Code reports is used, and the user\'s own name wins from then on', async t => {
  const { service, session, send, renamed, named } = await setup(t, 'claude', sink => sink.title?.('斯大林格勒保卫战沙盘推演'))
  await send('帮我把 @「a.mp4」 做成沙盘推演')
  assert.equal(session.title, '斯大林格勒保卫战沙盘推演')
  assert.deepEqual(named, [], 'a conversation the CLI already named is not named again')
  assert.equal(session.titleSource, 'agent')

  service.rename(session.id, '  我的   沙盘 ')
  assert.equal(session.title, '我的 沙盘')
  assert.equal(session.titleSource, 'user')
  await until(() => renamed.length === 1)
  assert.deepEqual(renamed[0], ['claude:thread-1:我的 沙盘', 'fake-claude'])

  await send('再加一段')
  assert.equal(session.title, '我的 沙盘', 'a later automatic title does not replace the user\'s')
  assert.throws(() => service.rename(session.id, '   '), /不能为空/)
  assert.throws(() => service.rename(session.id, '长'.repeat(65)), /最多 64/)
})

for (const provider of ['codex', 'claude'] as const) test(provider + ' names a conversation once after its first finished turn, and the name is kept with the project', async t => {
  const during: string[] = []
  const { service, session, send, named, make } = await setup(t, provider, (_, s) => { during.push(s.title) })
  await send('第一句话 @「片头.mp4」')
  assert.equal(during[0], '第一句话 片头.mp4')
  await until(() => session.titleSource === 'agent')
  assert.equal(session.title, '婚前婚后反差剪辑')
  assert.deepEqual(named, ['fake-' + provider + ':thread-1'])
  await send('第二句')
  await wait(30)
  assert.equal(named.length, 1, 'a named conversation is not named again')

  await service.dispose()
  const again = make()
  await again.initialize()
  const restored = again.snapshot().sessions.find(s => s.id === session.id)!
  assert.equal(restored.title, '婚前婚后反差剪辑')
  assert.equal(restored.titleSource, 'agent')
  await again.dispose()
})

test('a Codex conversation the user already named is not named by the agent', async t => {
  const { service, session, send, named } = await setup(t, 'codex')
  service.rename(session.id, '审片')
  await send('开始')
  await wait(30)
  assert.deepEqual(named, [])
  assert.equal(session.title, '审片')
})
