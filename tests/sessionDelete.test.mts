import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import type { AgentSession, AgentSink } from '../src/core/agent.ts'
import { AgentService } from '../src/main/agents/service.ts'

async function until(fn: () => boolean) {
  for (let i = 0; i < 400; i++) { if (fn()) return; await wait(10) }
  assert.fail('Timed out')
}

test('deleting a conversation removes it here and from the CLI, never while it runs', async t => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-delete-')))
  const work = join(root, 'work')
  await fs.mkdir(work)
  let release = () => {}
  let hold = false
  const runner = async (_: string, _session: AgentSession, _prompt: string, sink: AgentSink) => {
    sink.sessionId('thread-1')
    sink.message('answer', '好的')
    if (hold) await new Promise<void>(resolve => { release = resolve })
  }
  const forgotten: string[] = []
  let failure: Error | undefined
  const make = () => new AgentService({
    currentRoot: () => work, directory: join(root, 'app'), emit: () => {},
    detect: async () => [{ provider: 'codex', executable: 'fake-codex', available: true }],
    runners: { codex: runner, claude: runner },
    titles: { name: async () => '', rename: async () => {} },
    forget: async (session, executable) => { if (failure) throw failure; forgotten.push(session.providerSessionId + '@' + executable) },
  })
  const service = make()
  await service.initialize()
  t.after(async () => { release(); await service.dispose(); await fs.rm(root, { recursive: true, force: true }) })

  const session = await service.create('codex', work)
  hold = true
  void service.send({ sessionId: session.id, text: '你好', references: [] })
  await until(() => session.status === 'running')
  await assert.rejects(service.remove(session.id), /请先停止这个会话/)
  release()
  await until(() => session.status === 'completed')

  assert.deepEqual(await service.remove(session.id), {})
  assert.deepEqual(forgotten, ['thread-1@fake-codex'])
  assert.throws(() => service.get(session.id))
  await service.dispose()
  const again = make()
  await again.initialize()
  t.after(() => again.dispose())
  assert.equal(again.state(session.id), undefined, 'gone after a restart')

  hold = false
  const other = await again.create('codex', work)
  await again.send({ sessionId: other.id, text: '你好', references: [] })
  await until(() => other.status === 'completed')
  failure = Error('thread not found')
  const result = await again.remove(other.id)
  assert.match(result.cli ?? '', /Codex 自己的对话记录没有删掉：thread not found/, 'gone here even when the CLI could not forget it')
})
