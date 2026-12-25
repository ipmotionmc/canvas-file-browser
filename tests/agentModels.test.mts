import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { findModel, type AgentSession, type AgentSink } from '../src/core/agent.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { claudeModels, codexModels } from '../src/main/agents/models.ts'

const codex = (config: unknown) => ({
  async call(method: string, params: any) {
    if (method === 'config/read') { if (config instanceof Error) throw config; return { config } }
    return params.cursor
      ? { data: [{ model: 'b', displayName: 'B' }, { model: 'a', displayName: 'again' }] }
      : { data: [{ model: 'a', displayName: 'A', isDefault: true }, { model: 'secret', hidden: true }], nextCursor: 'next' }
  },
})

test('codex lists every visible page once and marks the configured model as default', async () => {
  assert.deepEqual(await codexModels(codex({ model: 'b' })), [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', isDefault: true }])
  assert.equal((await codexModels(codex({ model: null }))).find(m => m.isDefault)?.id, 'a')
  assert.equal((await codexModels(codex(Error('old CLI')))).find(m => m.isDefault)?.id, 'a')
  assert.deepEqual((await codexModels(codex({ model: 'custom' })))[0], { id: 'custom', label: 'custom', isDefault: true })
})

test('claude folds the default alias into its real model and respects configured settings', () => {
  const rows = [
    { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'claude-opus-9' },
    { value: 'opus', displayName: 'Opus 9', resolvedModel: 'claude-opus-9' },
    { value: 'haiku', displayName: 'Haiku 9', resolvedModel: 'claude-haiku-9' },
  ]
  assert.deepEqual(claudeModels(rows).map(m => [m.id, !!m.isDefault]), [['opus', true], ['haiku', false]])
  assert.deepEqual(claudeModels(rows, 'claude-haiku-9').map(m => [m.id, !!m.isDefault]), [['opus', false], ['haiku', true]])
  assert.deepEqual(claudeModels(rows, 'gateway/x')[0], { id: 'gateway/x', label: 'gateway/x', isDefault: true })
  assert.equal(claudeModels([rows[0], rows[2]]).find(m => m.isDefault)?.id, 'default')
  const list = claudeModels(rows)
  assert.equal(findModel(list, 'claude-haiku-9')?.id, 'haiku')
  assert.equal(findModel(list, 'claude-opus-9[1m]')?.id, 'opus')
  assert.equal(findModel(list, 'gone'), undefined)
})

test('model choice reaches the runner, survives restart privately and is cleared by a default retry', async t => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-model-')))
  const work = join(root, 'work')
  await fs.mkdir(work)
  const used: (string | undefined)[] = []
  let release: (() => void) | undefined, failure: string | undefined, probes = 0, offline = true
  const run = async (_: string, session: AgentSession, _prompt: string, sink: AgentSink) => {
    used.push(session.model)
    sink.sessionId('thread')
    sink.model!('reported')
    await new Promise<void>(resolve => { release = resolve })
    if (failure) throw Error(failure)
  }
  const start = async () => {
    const service = new AgentService({
      currentRoot: () => work, directory: join(root, 'app'), emit: () => {},
      detect: async () => [{ provider: 'codex', executable: 'fake', available: true, version: '1' }],
      models: async () => { probes++; if (offline) throw Error('offline'); return [{ id: 'a', label: 'A' }] },
      runners: { codex: run, claude: run },
    })
    await service.initialize()
    return service
  }
  const until = async (fn: () => boolean) => { for (let i = 0; i < 400; i++) { if (fn()) return; await wait(5) } assert.fail('Timed out') }
  let service = await start()
  t.after(async () => { release?.(); await service.dispose(); await fs.rm(root, { recursive: true, force: true }) })

  await assert.rejects(service.models('codex'), /offline/)
  offline = false
  await Promise.all([service.models('codex'), service.models('codex')])
  assert.equal(probes, 2)
  await service.models('codex', true)
  assert.equal(probes, 3)
  await assert.rejects(service.models('claude'), /未检测到/)

  await assert.rejects(service.create('codex', work, '--dangerous'), /模型参数/)
  const session = await service.create('codex', work, 'first')
  const turn = async (action: () => Promise<unknown>) => {
    release = undefined
    await action()
    await until(() => !!release)
    assert.throws(() => service.setModel(session.id, 'busy'), /任务结束后/)
    release!()
    await until(() => !service.hasActiveRuns)
  }
  const send = () => service.send({ sessionId: session.id, text: 'go', references: [] })
  await turn(send)
  assert.throws(() => service.setModel(session.id, '-x'), /模型参数/)
  service.setModel(session.id, 'vendor/second[1m]')
  failure = "The 'second' model is not supported when using Codex with a ChatGPT account"
  await turn(send)
  await service.dispose()
  const file = await fs.readFile(join(work, '.canvas', 'sessions', session.id + '.json'), 'utf8')
  assert.doesNotMatch(file, /usedModel|vendor\/second/)

  service = await start()
  const restored = service.snapshot().sessions.find(s => s.id === session.id)!
  assert.equal(restored.model, 'vendor/second[1m]')
  assert.equal(restored.usedModel, 'reported')
  failure = undefined
  await turn(() => service.send({ sessionId: session.id, retryMessageId: restored.messages.at(-1)!.id, strategy: 'defaultModel' }))
  assert.equal(restored.model, undefined)
  assert.deepEqual(used, ['first', 'vendor/second[1m]', undefined])
})

test('thinking levels come from each CLI catalog, and a model without them offers none', async () => {
  const levels = { async call(method: string) {
    if (method === 'config/read') return { config: {} }
    return { data: [
      { model: 'a', displayName: 'A', isDefault: true, defaultReasoningEffort: 'medium',
        supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }, { reasoningEffort: 'high' }, { reasoningEffort: '--bad' }] },
      { model: 'b', displayName: 'B', supportedReasoningEfforts: [] },
    ] }
  } }
  assert.deepEqual(await codexModels(levels), [
    { id: 'a', label: 'A', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', isDefault: true },
    { id: 'b', label: 'B' },
  ])
  const rows = [
    { value: 'opus', displayName: 'Opus', supportsEffort: true, supportedEffortLevels: ['low', 'high', 'max'] },
    { value: 'haiku', displayName: 'Haiku', supportsEffort: false, supportedEffortLevels: ['low'] },
  ]
  assert.deepEqual(claudeModels(rows).map(m => [m.id, m.efforts]), [['opus', ['low', 'high', 'max']], ['haiku', undefined]])
})

test('thinking level reaches the runner, survives restart and can go back to the default', async t => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-effort-')))
  const work = join(root, 'work')
  await fs.mkdir(work)
  const used: (string | undefined)[] = []
  let release: (() => void) | undefined
  const run = async (_: string, session: AgentSession, _prompt: string, sink: AgentSink) => {
    used.push(session.effort)
    sink.sessionId('thread')
    await new Promise<void>(resolve => { release = resolve })
  }
  const start = async () => {
    const service = new AgentService({
      currentRoot: () => work, directory: join(root, 'app'), emit: () => {},
      detect: async () => [{ provider: 'codex', executable: 'fake', available: true, version: '1' }],
      runners: { codex: run, claude: run },
    })
    await service.initialize()
    return service
  }
  const until = async (fn: () => boolean) => { for (let i = 0; i < 400; i++) { if (fn()) return; await wait(5) } assert.fail('Timed out') }
  let service = await start()
  t.after(async () => { release?.(); await service.dispose(); await fs.rm(root, { recursive: true, force: true }) })

  await assert.rejects(service.create('codex', work, undefined, '--x'), /思考强度/)
  const session = await service.create('codex', work, undefined, 'high')
  const turn = async () => {
    release = undefined
    await service.send({ sessionId: session.id, text: 'go', references: [] })
    await until(() => !!release)
    assert.throws(() => service.setEffort(session.id, 'low'), /任务结束后/)
    release!()
    await until(() => !service.hasActiveRuns)
  }
  await turn()
  assert.throws(() => service.setEffort(session.id, 'LOW; rm'), /思考强度/)
  service.setEffort(session.id, 'low')
  await service.dispose()
  service = await start()
  const restored = service.snapshot().sessions.find(s => s.id === session.id)!
  assert.equal(restored.effort, 'low')
  service.setEffort(session.id, null)
  await turn()
  assert.deepEqual(used, ['high', undefined])
})
