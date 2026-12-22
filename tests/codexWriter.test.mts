import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { codexWriterConflict, retryableMessage } from '../src/core/agent.ts'
import { forkConversation } from '../src/main/agents/codex.ts'
import { AgentService } from '../src/main/agents/service.ts'

test('native copy checks the last turn, source and directory before submitting input', async () => {
  const signal = new AbortController().signal
  const calls: string[] = []
  const params = { cwd: '/project', sandbox: 'workspace-write', modelProvider: 'canvas_http' }
  let status = 'inProgress'
  const copy = { id: 'new', forkedFromId: 'source', cwd: params.cwd }
  const rpc = { call: async (method: string, args: any) => {
    calls.push(method)
    assert.equal(args.threadId, 'source')
    if (method === 'thread/turns/list') return { data: [{ status }] }
    assert.equal(method, 'thread/fork')
    assert.equal(args.sandbox, params.sandbox)
    assert.equal(args.modelProvider, params.modelProvider)
    assert.equal(args.deferGoalContinuation, true)
    return { thread: copy }
  } }
  const fork = () => forkConversation(rpc, 'source', params, signal)
  await assert.rejects(fork(), /仍在执行/)
  assert.deepEqual(calls, ['thread/turns/list'])
  status = 'completed'
  assert.equal((await fork()).thread.id, 'new')
  copy.cwd = '/unrelated'
  await assert.rejects(fork(), /工作目录/)
  copy.cwd = params.cwd
  copy.forkedFromId = 'wrong'
  await assert.rejects(fork(), /来源/)
})

test('a locked Codex session can retry the original or fork explicitly without duplicate prompts or a model override', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'bohu-writer-')))
  const thread = randomUUID()
  const failure = 'thread ' + thread + ' already has an active writer'
  const attempts: string[] = []
  const service = new AgentService({
    directory: join(root,'state'), currentRoot: () => root, emit: () => {},
    detect: async () => [{provider:'codex', available:true, executable:'fake'}],
    runners: {
      claude: async () => assert.fail('unexpected Claude call'),
      codex: async (_exe, session, prompt, sink, _signal, _refs, _media, _browser, defaultModel, _env, options) => {
        assert.equal(defaultModel, false)
        assert.equal(prompt, '继续')
        attempts.push(options?.fork ? 'fork' : 'resume')
        if (options?.fork) {
          assert.equal(session.providerSessionId, thread)
          sink.sessionId('copy')
          sink.message('done', '已完成')
        } else {
          sink.sessionId(thread)
          throw Error(failure)
        }
      },
    },
  })
  t.after(async () => { await service.dispose(); await rm(root, { recursive:true, force:true }) })
  const idle = async () => {
    for(let i=0;i<300 && service.hasActiveRuns;i++) await wait(10)
    assert.equal(service.hasActiveRuns, false)
  }
  await service.initialize()
  const session = await service.create('codex', root)
  const sessionId = session.id
  await service.send({sessionId, text:'继续', references:[]})
  await idle()
  assert.ok(codexWriterConflict(session))
  assert.ok(!codexWriterConflict({...session, providerSessionId:'other'}))
  assert.ok(!codexWriterConflict({...session, error:'unrelated: '+failure}))
  assert.equal(retryableMessage({...session, changesNote:'partial'}), undefined)
  const retry = {sessionId, retryMessageId:session.messages[0].id}
  await assert.rejects(service.send(retry), /会话已更新/)
  await service.send({...retry, strategy:'resume'})
  await idle()
  assert.equal(session.providerSessionId, thread)
  await service.send({...retry, strategy:'fork'})
  await idle()
  assert.equal(session.providerSessionId, 'copy')
  assert.deepEqual(attempts, ['resume','resume','fork'])
  assert.deepEqual(session.messages.map(m => m.text), ['继续','已完成'])
  await assert.rejects(service.send({...retry, strategy:'fork'}), /会话已更新/)
})
