import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { JsonLines } from '../src/main/agents/transport.ts'
import { pathWithin, scopedPath, snapshotFiles, changedFiles } from '../src/main/agents/files.ts'
import { AgentRepository } from '../src/main/agents/repository.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { agentBusy } from '../src/core/agent.ts'
import { ClaudeTextMessages } from '../src/main/agents/claudeText.ts'
import { claudeApproval } from '../src/main/agents/claudeTools.ts'
import type { AgentSession, AgentSink } from '../src/core/agent.ts'
import type { BrowserBridge } from '../src/main/douyin/agent.ts'

async function fixture(t: any, beforeRemove?: () => Promise<void>) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'cfb-agent-'))
  const root = await fs.realpath(dir)
  t.after(async () => {
    try { await beforeRemove?.() }
    finally { await fs.rm(root, { recursive: true, force: true }) }
  })
  return root
}
async function eventually(check: () => boolean) {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)) }
  assert.fail('Expected asynchronous state was not reached')
}

test('Claude final text replaces streamed text even when the SDK omits a thinking block', () => {
  const messages = new Map<string, string>()
  const stream = new ClaudeTextMessages((id, text, delta) => messages.set(id, (delta ? messages.get(id) ?? '' : '') + text))
  stream.stream({ type: 'message_start', message: { id: 'm1' } })
  stream.stream({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'internal' } })
  stream.stream({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '脚本' } })
  stream.stream({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '已写入' } })
  stream.stream({ type: 'content_block_delta', index: 3, delta: { type: 'text_delta', text: '路径：script.md' } })
  stream.complete({ id: 'm1', content: [{ type: 'text', text: '脚本已写入。' }, { type: 'tool_use' }, { type: 'text', text: '路径：script.md' }] })
  assert.deepEqual([...messages.values()], ['脚本已写入。', '路径：script.md'])
})

test('NDJSON preserves Chinese split inside multibyte chunks and multiple events', () => {
  const values: unknown[] = [], lines = new JsonLines(value => values.push(value))
  const input = Buffer.from('{"delta":"脚本已写入"}\n{"id":2,"result":{}}\r\n')
  for (const byte of input) lines.push(Buffer.from([byte]))
  assert.deepEqual(values, [{ delta: '脚本已写入' }, { id: 2, result: {} }])
  assert.throws(() => new JsonLines(() => {}, 3).push(Buffer.from('12345')), /过大/)
  assert.throws(() => new JsonLines(() => {}).push(Buffer.from('invalid\n')))
})

test('workspace scoping rejects sibling prefixes, parent traversal and symlink escapes', async t => {
  const root = await fixture(t), work = join(root, 'work'), other = join(root, 'outside')
  await fs.mkdir(work); await fs.mkdir(other)
  await fs.symlink(other, join(work, 'escape'))
  assert.equal(pathWithin(work, work + '-other/file.md'), false)
  assert.equal(await scopedPath(work, '../outside/story.md'), false)
  assert.equal(await scopedPath(work, 'escape/new/story.md'), false)
  assert.equal(await scopedPath(work, 'new/story.md'), true)
})

test('file reconciliation detects native script changes and never invents removals after partial scans', async t => {
  const root = await fixture(t)
  await fs.writeFile(join(root, 'old.md'), 'old')
  await fs.writeFile(join(root, 'delete.csv'), 'id,title')
  const before = await snapshotFiles(root)
  await fs.writeFile(join(root, 'old.md'), 'new')
  await fs.unlink(join(root, 'delete.csv'))
  await fs.mkdir(join(root, '分镜'))
  await fs.writeFile(join(root, '分镜', 'script.csv'), 'id,title\n1,开场')
  await fs.writeFile(join(root, 'layout.json'), '{}')
  const after = await snapshotFiles(root)
  assert.deepEqual(changedFiles(before, after).map(file => [file.name, file.kind]).sort(), [['delete.csv', 'deleted'], ['old.md', 'modified'], ['script.csv', 'added']])
  assert.equal(changedFiles(before, { files: new Map(), partial: true }).length, 0)
  assert.equal(changedFiles({ files: new Map(), partial: true }, after).length, 0)
})

test('atomic session saves preserve the latest completed turn, recover interrupted work, and reject corrupt data', async t => {
  const root = await fixture(t), repo = new AgentRepository(join(root, 'sessions.json'))
  const session: AgentSession = { id: 'a', title: 'test', provider: 'codex', cwd: root, status: 'running', activity: 'running', createdAt: 1, updatedAt: 1, messages: [], changes: [], requests: [{ id: 'secret', kind: 'approval', title: 'ask', detail: 'do not persist' }] }
  await repo.save([session])
  assert.equal((await repo.load())[0].status, 'stopped')
  assert.deepEqual((await repo.load())[0].requests, [])
  const first = repo.save([session]); session.status = 'completed'; session.providerSessionId = 'native-session'; const last = repo.save([session])
  await Promise.all([first, last])
  assert.equal((await repo.load())[0].status, 'completed')
  assert.equal((await repo.load())[0].providerSessionId, 'native-session')
  await fs.writeFile(join(root, 'sessions.json'), '{broken')
  await assert.rejects(repo.load(), /保留原文件/)
})

test('service binds cwd, streams and persists native session identity, gates approvals and reconciles files', async t => {
  const root = await fixture(t, () => service.dispose()), work = join(root, 'work')
  await fs.mkdir(work)
  let nativeResume: string | undefined
  let accepted = false
  const run = async (_executable: string, session: AgentSession, _prompt: string, sink: AgentSink) => {
    nativeResume = session.providerSessionId
    sink.sessionId('native-thread')
    sink.message('answer', '正在', true); sink.message('answer', '写脚本', true)
    accepted = (await sink.request({ kind: 'approval', title: 'A command', detail: 'test command' })).approved
    if (accepted) await fs.writeFile(join(work, 'script.md'), '# 宣传脚本')
    sink.message('answer', '文件已写入')
  }
  const service = new AgentService({ directory: join(root, 'store'), currentRoot: () => work, emit: () => {}, detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }], runners: { codex: run, claude: run } })
  await service.initialize()
  await assert.rejects(service.create('codex', root), /工作目录/)
  const session = await service.create('codex', work)
  await service.send({ sessionId: session.id, text: '写脚本', references: [] })
  await assert.rejects(service.send({ sessionId: session.id, text: 'duplicate', references: [] }), /尚未结束/)
  await eventually(() => session.status === 'waiting')
  assert.equal(accepted, false)
  assert.throws(() => service.answer(session.id, session.requests[0].id,
    { approved: true, allowForTurn: true }), /不支持本轮授权/)
  service.answer(session.id, session.requests[0].id, { approved: true })
  await eventually(() => session.status === 'completed')
  assert.equal(accepted, true); assert.equal(nativeResume, undefined)
  assert.equal(session.cwd, work); assert.equal(session.changes[0].name, 'script.md')
  assert.deepEqual(session.messages.filter(m => m.role === 'assistant').map(m => m.text), ['文件已写入'])
  await service.send({ sessionId: session.id, text: '继续修改', references: [] })
  await eventually(() => session.status === 'waiting')
  assert.equal(nativeResume, 'native-thread')
  service.stop(session.id)
  await eventually(() => session.status === 'stopped')
  await assert.rejects(async () => service.answer(session.id, 'expired', { approved: true }), /已结束/)
  assert.equal(session.requests.length, 0)
})

test('service refuses cross-workspace references before invoking the CLI', async t => {
  const root = await fixture(t, () => service.dispose()), work = join(root, 'work')
  await fs.mkdir(work); await fs.writeFile(join(root, 'private.md'), 'private')
  let called = 0
  const run = async (_path: string, _session: AgentSession, _prompt: string, sink: AgentSink) => { called++; await sink.request({ kind: 'approval', title: 'wait', detail: '' }) }
  const service = new AgentService({ directory: join(root, 'store'), currentRoot: () => work, emit: () => {}, detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }], runners: { codex: run, claude: run } })
  await service.initialize()
  const first = await service.create('codex', work), second = await service.create('codex', work)
  await service.send({ sessionId: first.id, text: 'read', references: [{ name: 'private.md', path: join(root, 'private.md'), kind: 'file' }] })
  await eventually(() => first.status === 'failed'); assert.equal(called, 0)
  await service.send({ sessionId: first.id, text: 'task', references: [] })
  await eventually(() => first.status === 'waiting')
  service.stop(first.id)
  await eventually(() => !agentBusy(first.status))
  assert.equal(second.status, 'idle')
})

test('where a conversation compacts is chosen for each CLI, kept, and given to its runs', async t => {
  const root = await fixture(t, () => service.dispose()), work = join(root, 'work'), limits: unknown[] = [], shown: unknown[] = []
  await fs.mkdir(work)
  const run = async (_path: string, session: AgentSession, _prompt: string, sink: AgentSink, _signal: AbortSignal, ...rest: unknown[]) => { sink.sessionId('native'); limits.push([session.provider, (rest.at(-1) as { limit?: number }).limit]) }
  const open = () => new AgentService({ directory: join(root, 'store'), currentRoot: () => work, emit: () => {}, detect: async () => (['claude', 'codex'] as const).map(provider => ({ provider, available: true, executable: 'fake' })), runners: { codex: run, claude: run },
    usage: { meter: () => ({}), held: () => undefined, context: (_id, use, settled) => { shown.push([use.window, settled]) } }, resting: async (_path, _session, limit) => ({ used: 1, window: limit ?? 258400 }), titles: { name: async () => '', rename: async () => {} } })
  let service = open(); await service.initialize()
  const codex = await service.create('codex', work), claude = await service.create('claude', work)
  const say = async (session: AgentSession) => { await service.send({ sessionId: session.id, text: '好', references: [] }); await eventually(() => !agentBusy(session.status)) }
  await say(codex)
  await assert.rejects(service.setContextLimit(codex.id, 50), /无效/)
  await service.setContextLimit(codex.id, 150000)
  assert.deepEqual(shown, [[150000, true]], 'the figures follow at once')
  await say(codex); await say(claude)
  await service.setAutoApprove(true)
  await service.dispose(); service = open(); await service.initialize()
  assert.equal((await service.context(codex.id)).limit, 150000); assert.equal((await service.context(claude.id)).limit, undefined)
  await service.setContextLimit(codex.id, null)
  assert.deepEqual(await service.context(codex.id), {})
  assert.deepEqual(limits, [['codex', undefined], ['codex', 150000], ['claude', undefined]])
})
test('a conversation is compacted on request, once at a time, and says so', async t => {
  const root = await fixture(t, () => service.dispose()), work = join(root, 'work'), kept = new Map<string, { used: number; window: number }>()
  await fs.mkdir(work)
  let release = () => {}, works = true, native = 'native'
  const run = async (_path: string, session: AgentSession, prompt: string, sink: AgentSink, signal: AbortSignal, ...rest: unknown[]) => {
    sink.sessionId(native)
    if (prompt !== '/compact') { sink.tool('t', '读取文件', 'x', 'completed'); sink.cost?.({ t: 1234, unknown: 5 }); sink.context?.({ used: 900, window: 1000 }, true); return }
    assert.equal((rest.at(-1) as { compact?: boolean }).compact, true)
    await new Promise<void>(done => { release = done; signal.addEventListener('abort', () => done()) })
    if (!signal.aborted && works) { sink.context?.({ used: 100, window: 1000 }); sink.compacted?.(false) }
  }
  const usage = { meter: (_turn: string, session: AgentSession) => ({ context: (use: { used: number; window: number }) => { kept.set(session.id, use) } }), held: (id: string) => kept.get(id) }
  const service = new AgentService({ directory: join(root, 'store'), currentRoot: () => work, emit: () => {}, detect: async () => [{ provider: 'claude', available: true, executable: 'fake' }], runners: { codex: run, claude: run }, usage, titles: { name: async () => '' } })
  await service.initialize()
  const session = await service.create('claude', work)
  assert.throws(() => service.compact(session.id), /没有可以压缩/)
  await service.send({ sessionId: session.id, text: '读一下', references: [] })
  await eventually(() => session.status === 'completed')
  assert.equal(session.messages.find(m => m.role === 'tool')!.tokens, 1234)
  const next = () => new Promise(done => setImmediate(done))
  service.compact(session.id)
  assert.equal(session.status, 'running'); assert.match(session.activity, /压缩/)
  assert.equal(session.compacting, true)
  assert.throws(() => service.compact(session.id), /尚未结束/)
  await assert.rejects(service.send({ sessionId: session.id, text: '等等', references: [] }), /尚未结束/)
  await next(); release(); await eventually(() => !agentBusy(session.status))
  assert.equal(session.status, 'completed'); assert.equal(session.runId, undefined); assert.equal(session.compacting, undefined)
  assert.deepEqual(session.messages.at(-1)!.compact, { from: 900, to: 100 })
  // Stopped: nothing is said, and what was written meanwhile waits instead of going out some other time.
  service.compact(session.id); await next()
  await service.followUp({ action: 'queue', runId: session.runId!, input: { sessionId: session.id, text: '等会儿', references: [] } })
  assert.equal(session.queue![0].automatic, true)
  service.stop(session.id); await eventually(() => !agentBusy(session.status))
  assert.equal(session.queue![0].automatic, undefined)
  assert.equal(session.status, 'completed'); assert.equal(session.messages.filter(m => m.role === 'notice').length, 1)
  works = false
  service.compact(session.id); await next(); release(); await eventually(() => !agentBusy(session.status))
  assert.equal(session.status, 'completed'); assert.equal(session.messages.at(-1)!.compact!.failed, '请稍后再试')
  assert.equal(session.messages.find(m => m.role === 'tool')!.tokens, 1234)
  // Done well, the waiting message goes out.
  works = true; service.compact(session.id); await next()
  await service.followUp({ action: 'now', sessionId: session.id, id: session.queue![0].id, runId: session.runId! })
  release(); await eventually(() => session.messages.some(m => m.role === 'user' && m.text === '等会儿') && session.status === 'completed')
  assert.equal(session.queue?.length ?? 0, 0)
  // A conversation that the CLI starts anew holds none of the earlier results.
  native = 'another'; await service.send({ sessionId: session.id, text: '再来', references: [] }); await eventually(() => session.status === 'completed' && session.providerSessionId === 'another')
  assert.deepEqual(session.messages.filter(m => m.role === 'tool').map(m => m.tokens), [undefined, undefined, 1234])
})

test('sessions in the same directory run together, and each change list says it may include the other', async t => {
  const root = await fixture(t, () => service.dispose()), work = join(root, 'work')
  await fs.mkdir(join(work, 'sub'), { recursive: true })
  const release: Record<string, () => void> = {}
  const run = async (_path: string, session: AgentSession, prompt: string, sink: AgentSink) => {
    // A follow-up prompt carries earlier turns, so only the newest instruction counts.
    const latest = [...prompt.matchAll(/write (\S+)( and wait)?/g)].at(-1)!
    await fs.writeFile(join(session.cwd, latest[1]), latest[1])
    if (latest[2]) await new Promise<void>(resolve => { release[session.id] = resolve })
    sink.message('answer', 'done')
  }
  const service = new AgentService({ directory: join(root, 'store'), currentRoot: () => work, emit: () => {}, detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }, { provider: 'claude', available: true, executable: 'fake' }], runners: { codex: run, claude: run } })
  await service.initialize()
  const first = await service.create('codex', work), second = await service.create('claude', join(work, 'sub'))
  await service.send({ sessionId: first.id, text: 'write a.md and wait', references: [] })
  await eventually(() => !!release[first.id])
  await service.send({ sessionId: second.id, text: 'write b.md and wait', references: [] })
  await eventually(() => !!release[second.id])
  assert.equal(first.status, 'running'); assert.equal(second.status, 'running')
  release[first.id](); release[second.id]()
  await eventually(() => first.status === 'completed' && second.status === 'completed')
  assert.deepEqual(first.changes.map(c => c.name).sort(), ['a.md', 'b.md'])
  assert.match(first.changesNote ?? '', /其他会话/)
  assert.match(second.changesNote ?? '', /其他会话/)
  await service.send({ sessionId: first.id, text: 'write c.md', references: [] })
  await eventually(() => first.status === 'completed' && first.changes.some(c => c.name === 'c.md'))
  assert.equal(first.changesNote, undefined)
})

test('a step keeps what it did and when it ended, and the running line says when it is the model thinking', async t => {
  const root = await fixture(t, () => service.dispose()), work = join(root, 'work')
  await fs.mkdir(work)
  let release!: () => void
  const run = async (_path: string, _session: AgentSession, _prompt: string, sink: AgentSink) => {
    sink.activity('对照角色色卡', 'thinking')
    sink.tool('c1', '运行命令', 'cat a.md\nhello', 'running', undefined, undefined, { kind: 'read', targets: [join(work, 'a.md')], outputAt: 9 })
    await new Promise<void>(resolve => { release = resolve })
    sink.tool('c1', '运行命令', 'cat a.md\nhello', 'completed', undefined, undefined, { kind: 'read', targets: [join(work, 'a.md')], outputAt: 9, exitCode: 0 })
    sink.activity('Codex 正在处理结果')
    sink.message('answer', 'done')
  }
  const service = new AgentService({ directory: join(root, 'store'), currentRoot: () => work, emit: () => {}, detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }], runners: { codex: run, claude: run } })
  await service.initialize()
  const session = await service.create('codex', work)
  await service.send({ sessionId: session.id, text: 'read a.md', references: [] })
  await eventually(() => !!release)
  const step = session.messages.find(m => m.role === 'tool')!
  assert.equal(session.activityKind, 'thinking')
  assert.equal(step.endedAt, undefined)
  release()
  await eventually(() => session.status === 'completed')
  assert.equal(step.step?.exitCode, 0)
  assert.ok(step.endedAt! >= step.at)
  assert.equal(session.activityKind, undefined)
})

test('a normal model reply cannot mask a failed capture, and retry on the same session can recover',async t=>{
  const root=await fixture(t, () => service.dispose()), work=join(root,'work')
  await fs.mkdir(work)
  const run=async (_path:string,_session:AgentSession,_text:string,sink:AgentSink,_signal:AbortSignal,_references?:unknown,_media?:unknown,browser?:BrowserBridge)=>{
    assert.ok(browser)
    await browser({kind:'comments'})
    sink.message('done','操作结束')
  }
  let attempt=0
  const service=new AgentService({directory:join(root,'store'),currentRoot:()=>work,emit:()=>{},detect:async()=>[{provider:'codex',available:true,executable:'test'}],
    runners:{codex:run,claude:run},browser:async(_request,cwd,_signal,progress)=>{
      progress?.('正在检查页面')
      if(!attempt++)throw Error('作品加载超时')
      const path=join(cwd,'评论.csv')
      await fs.writeFile(path,'评论\n测试')
      return {file:{id:'result',path,name:'评论.csv',kind:'file',size:13,mtime:Date.now()},count:1,note:'已保存 1 条评论',source:'https://www.douyin.com/video/7718311826370399514'}
    }
  })
  await service.initialize()
  const session=await service.create('codex',work)
  const send=async()=>{
    await service.send({sessionId:session.id,text:'采集评论',references:[]})
    await eventually(()=>!agentBusy(session.status))
  }
  await send()
  assert.equal(session.status,'failed')
  assert.equal(session.error,'作品加载超时')
  await send()
  assert.equal(session.status,'completed')
  assert.equal(session.error,undefined)
  const steps=session.messages.filter(m=>m.browserStep)
  assert.deepEqual(steps.map(m=>m.state),['failed','completed'])
  assert.equal(steps[1].browserStep?.file?.path,join(work,'评论.csv'))
})

test('model retry uses the original request once, with its references and thread', async t => {
  const root = await fixture(t, () => service.dispose()), work = join(root, 'work')
  await fs.mkdir(work)
  const path = join(work, '分镜表.csv')
  await fs.writeFile(path, '镜号')
  const attempts: { prompt: string; thread?: string; retry?: boolean }[] = []
  const service = new AgentService({
    directory: join(root, 'store'), currentRoot: () => work, emit: () => {},
    detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }],
    runners: {
      claude: async () => assert.fail(),
      codex: async (_exe, session, prompt, sink, _signal, refs, _media, _browser, retry) => {
        attempts.push({prompt, thread: session.providerSessionId, retry})
        assert.equal(refs?.[0].path, path)
        if (!retry) {
          sink.sessionId('thread')
          throw new Error("The 'unsupported-model' model is not supported when using Codex with a ChatGPT account.")
        }
        sink.message('response', '完成')
      },
    },
  })
  await service.initialize()
  const session = await service.create('codex', work)
  const skill = { title: '分镜制作', instructions: '仅生成要求的镜头。' }
  const input = {sessionId: session.id, text: '整理分镜', replyLanguage: 'en' as const, references: [{path, name: '分镜表.csv', kind: 'file' as const}], skill}
  for (const invalid of [null, { ...skill, title: '' }, { ...skill, instructions: 'x'.repeat(16001) }])
    await assert.rejects(service.send({ ...input, skill: invalid }), /技能/)
  assert.equal(session.messages.length, 0)
  await service.send(input)
  skill.instructions = '后续编辑过的说明'
  await eventually(() => session.status === 'failed')
  const retry = {sessionId: session.id, retryMessageId: session.messages[0].id}
  await assert.rejects(service.send({...retry, retryMessageId:'stale'}), /会话已更新/)
  session.changes.push({path, name:'分镜表.csv', kind:'modified'})
  await assert.rejects(service.send(retry), /会话已更新/)
  session.changes = []
  session.messages.push({id:'tool', role:'tool', text:'生成', at:Date.now()})
  await assert.rejects(service.send(retry), /会话已更新/)
  session.messages.pop()
  await service.send(retry)
  await assert.rejects(service.send(retry), /会话已更新/)
  await eventually(() => session.status === 'completed')
  assert.deepEqual(session.messages.map(m => m.role), ['user', 'assistant'])
  assert.equal(session.error, undefined)
  assert.equal(attempts.length, 2)
  assert.equal(session.messages[0].text, '整理分镜')
  assert.equal(session.messages[0].replyLanguage, 'en')
  assert.match(attempts[0].prompt, /English/)
  assert.equal(session.messages[0].skill?.instructions, '仅生成要求的镜头。')
  assert.equal(attempts[0].prompt.split('仅生成要求的镜头。').length, 2)
  assert.ok(!attempts[0].prompt.includes(skill.instructions))
  assert.deepEqual(attempts[1], {prompt:attempts[0].prompt, thread:'thread', retry:true})
  await assert.rejects(service.send(retry), /会话已更新/)
})

test('canvas batch references preserve order, deduplicate, and reject whole invalid batches', async () => {
  const { mergeReferences } = await import('../src/renderer/src/agent/draftReferences.ts')
  const files = Array.from({ length: 25 }, (_, i) => ({ path: '/art/' + i, name: String(i), kind: 'file' as const }))
  const current = [files[0]]
  assert.deepEqual(mergeReferences(current, [files[1], files[0], files[1]], '/art').references, files.slice(0, 2))
  assert.equal(mergeReferences(current, files.slice(0, 24), '/art').references?.length, 24)
  assert.match(mergeReferences(current, files, '/art').error!, /24/)
  assert.match(mergeReferences(current, [files[1], { ...files[2], path: '/artist/2' }], '/art').error!, /工作目录/)
  assert.deepEqual(current, [files[0]])
})

test('composer consent handles a pending command, isolates sessions and expires after one turn or restart', async t => {
  const root = await fixture(t, async () => { await service.dispose() })
  const work = join(root, 'work')
  await fs.mkdir(work)
  const run = async (_path: string, _session: AgentSession, _prompt: string, sink: AgentSink) => {
    for (const title of ['one','two']) {
      const result = await sink.request({ kind: 'approval', title, detail: '', autoEligible: true })
      if (!result.approved) return
    }
    await sink.request({ kind: 'question', title: 'choose', detail: '', questions: [] })
    await sink.request({ kind: 'approval', title: 'external', detail: '' })
    await sink.request({ kind: 'approval', title: 'three', detail: '', autoEligible: true })
  }
  const make = () => new AgentService({
    directory: join(root, 'store'), currentRoot: () => work, emit: () => {},
    detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }],
    runners: { codex: run, claude: run },
  })
  let service = make()
  await service.initialize()
  const a = await service.create('codex', work), b = await service.create('codex', work)
  const start = () => service.send({ sessionId: a.id, text: 'work', references: [] })
  const wait = (label: string) => eventually(() => a.requests[0]?.title === label)
  const answer = () => service.answer(a.id, a.requests[0].id, { approved: true })
  assert.throws(() => service.setApprovalMode(a.id, 'unknown' as never))
  await start()
  await wait('one')
  service.setApprovalMode(a.id, 'turn')
  await wait('choose')
  answer()
  await wait('external')
  answer()
  await eventually(() => a.status === 'completed')
  assert.deepEqual(service.snapshot().approvalModes, {})
  await start()
  await wait('one')
  service.setApprovalMode(a.id, 'session')
  await wait('choose')
  assert.deepEqual(service.snapshot().approvalModes, { [a.id]: 'session' })
  answer()
  await wait('external')
  answer()
  await eventually(() => a.status === 'completed')
  await start()
  await wait('choose')
  service.setApprovalMode(a.id, 'ask')
  answer()
  await wait('external')
  answer()
  await wait('three')
  service.stop(a.id)
  await eventually(() => a.status === 'stopped')
  service.setApprovalMode(b.id, 'session')
  await service.dispose()
  service = make()
  await service.initialize()
  assert.ok(service.snapshot().sessions.some(s => s.id === b.id))
  assert.deepEqual(service.snapshot().approvalModes, {})
})

test('auto-approval covers every tool Claude Code asks about, while questions still wait', async t => {
  const root = await fixture(t, async () => { await service.dispose() })
  const work = join(root, 'work')
  await fs.mkdir(work)
  const answers: boolean[] = []
  const run = async (_path: string, _session: AgentSession, _prompt: string, sink: AgentSink) => {
    for (const [name, input] of [['WebFetch', { url: 'https://example.com' }], ['Read', { file_path: '/etc/hosts' }], ['mcp__other__tool', {}]] as const)
      answers.push((await sink.request(claudeApproval(name, input))).approved)
    await sink.request({ kind: 'question', title: 'choose', detail: '', questions: [] })
  }
  const service = new AgentService({
    directory: join(root, 'store'), currentRoot: () => work, emit: () => {},
    detect: async () => [{ provider: 'claude', available: true, executable: 'fake' }],
    runners: { codex: run, claude: run },
  })
  await service.initialize()
  const session = await service.create('claude', work)
  service.setApprovalMode(session.id, 'session')
  await service.send({ sessionId: session.id, text: 'work', references: [] })
  await eventually(() => session.requests[0]?.title === 'choose')
  assert.deepEqual(answers, [true, true, true])
  assert.equal(claudeApproval('WebFetch', {}).title, 'Claude Code 请求使用 WebFetch')
  service.answer(session.id, session.requests[0].id, { approved: true })
  await eventually(() => session.status === 'completed')
})

test('approving every conversation is an app setting that outlives a restart until turned off', async t => {
  const root = await fixture(t, async () => { await service.dispose() })
  const work = join(root, 'work')
  await fs.mkdir(work)
  const run = async (_path: string, _session: AgentSession, _prompt: string, sink: AgentSink) => {
    await sink.request({ kind: 'approval', title: 'local', detail: '', autoEligible: true })
    await sink.request({ kind: 'approval', title: 'external', detail: '' })
  }
  const make = () => new AgentService({
    directory: join(root, 'store'), currentRoot: () => work, emit: () => {},
    detect: async () => [{ provider: 'codex', available: true, executable: 'fake' }],
    runners: { codex: run, claude: run },
  })
  let service = make()
  await service.initialize()
  assert.equal(service.snapshot().autoApprove, false)
  const a = await service.create('codex', work)
  await service.send({ sessionId: a.id, text: 'work', references: [] })
  await eventually(() => a.requests[0]?.title === 'local')
  // Turning it on answers what is already waiting.
  await service.setAutoApprove(true)
  await eventually(() => a.requests[0]?.title === 'external')
  service.answer(a.id, a.requests[0].id, { approved: true })
  await eventually(() => a.status === 'completed')
  await service.dispose()

  service = make()
  await service.initialize()
  assert.equal(service.snapshot().autoApprove, true)
  const b = await service.create('codex', work)
  await service.send({ sessionId: b.id, text: 'work', references: [] })
  await eventually(() => b.requests[0]?.title === 'external')
  service.answer(b.id, b.requests[0].id, { approved: true })
  await eventually(() => b.status === 'completed')

  await service.setAutoApprove(false)
  await service.send({ sessionId: b.id, text: 'again', references: [] })
  await eventually(() => b.requests[0]?.title === 'local')
  service.stop(b.id)
  await eventually(() => b.status === 'stopped')
  await service.dispose()
  service = make()
  await service.initialize()
  assert.equal(service.snapshot().autoApprove, false)
})
