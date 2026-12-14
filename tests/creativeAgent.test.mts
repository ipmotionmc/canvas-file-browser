import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOUD_ROOT as root } from '../src/core/cloud.ts'
import type { CreativePlan } from '../src/core/creative.ts'
import { WorkspaceMedia } from '../services/workspace/media.ts'
import { CreativeAgent } from '../services/workspace/creativeAgent.ts'
import { openStore, Storage } from '../services/workspace/storage.ts'
import type { GenerationProvider } from '../src/main/media/provider.ts'

const plan: CreativePlan = {
  action: 'sequence',
  title: '晨湖轻舟',
  answer: '先构图，再推镜。',
  shots: [{ time: '0-5s', visual: '湖', motion: '推镜' }],
  imagePrompt: '晨雾',
  videoPrompt: '推镜，水声',
  aspectRatio: '16:9',
  duration: 5,
  generateAudio: true,
  useLastImage: false,
}
async function fixture(t: TestContext, next: CreativePlan = plan) {
  const directory = await mkdtemp(join(tmpdir(), 'creative-'))
  const db = openStore(':memory:')
  const store = new Storage(db, 'alice')
  const calls: string[] = []
  const briefs: import('../src/core/creative.ts').PlannerInput[] = []
  const provider: GenerationProvider = {
    capabilities: () => ({ image: true, video: true, references: true }),
    image: async () => {
      calls.push('image')
      return { data: Buffer.from('picture'), mime: 'image/jpeg' }
    },
    video: async (input, refs) => {
      calls.push('video:' + refs.length + ':' + input.generateAudio)
      return 'mock'
    },
    poll: async () => ({ state: 'succeeded', url: 'mock' }),
    download: async () => Buffer.from('video'),
  }
  const worker = new WorkspaceMedia(db, { directory, provider, pollMs: 1 })
  const agent = new CreativeAgent(
    db,
    async (input) => {
      briefs.push(input)
      calls.push('plan')
      return next
    },
    worker
  )
  t.after(async () => {
    await agent.settle()
    await worker.settle()
    db.close()
    await rm(directory, { recursive: true, force: true })
  })
  return { store, db, agent, calls, provider, worker, briefs }
}
test('sequence persists one turn, uses the produced image and preserves audio on retry', async (t) => {
  const { store, db, agent, calls } = await fixture(t)
  const args = [null, '请帮我制作短片', root, randomUUID()]
  const { id } = agent.send(store, args)
  assert.equal(agent.send(store, args).id, id)
  assert.throws(() => agent.send(store, [id, '再做一个', root, randomUUID()]))
  await agent.wait()
  const result = agent.send(store, args)
  assert.equal(result.title, '晨湖轻舟')
  assert.equal(result.status, 'completed')
  assert.deepEqual(calls, ['plan', 'image', 'video:1:true'])
  assert.equal(store.messages(id).length, 1)
  assert.deepEqual(new Storage(db, 'bob').messages(id), [])
  const saved = new Storage(db, 'alice').messages(id)[0].run!
  const steps = saved.steps!
  assert.deepEqual(steps.map(s => s.kind), ['plan','storyboard','image','video'])
  assert.ok(steps.every((s,i)=>s.startedAt <= (steps[i+1]?.startedAt ?? saved.updatedAt)))
  const out = saved.outputs
  assert.deepEqual(
    out.map((o) => o.kind),
    ['storyboard', 'image', 'video']
  )
  assert.match(Buffer.from(store.content(out[0].path)).toString(), /时间.*画面.*运镜/)
  const record = store.mediaHistory(out[2].path).records[0]
  assert.equal(record.seed.references[0].expectedHash, store.mediaHistory(out[1].path).hash)
  assert.equal(Buffer.from(store.snapshot(record.id, 0).bytes).toString(), 'picture')
  assert.equal(store.list(root).filter((f) => f.seed).length, 2)
})
test('stop during planning never creates a seed', async (t) => {
  const { agent, store, calls } = await fixture(t)
  const { id } = agent.send(store, [null, '生成', root, randomUUID()])
  agent.stop(id)
  await agent.wait()
  assert.equal(store.messages(id)[0].run?.status, 'stopped')
  assert.deepEqual(store.messages(id)[0].run?.steps?.map(s => s.kind), ['plan'])
  assert.deepEqual(calls, ['plan'])
  assert.equal(store.list(root).length, 0)
})
test('stopping while an image is queued detaches it and prevents video submission', async (t) => {
  const { store, agent, worker, provider, calls } = await fixture(t)
  const entered = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<void>()
  provider.image = async () => {
    entered.resolve()
    await ready.promise
    return { data: Buffer.from('picture'), mime: 'image/jpeg' }
  }
  const { id } = agent.send(store, [null, '生成', root, randomUUID()])
  await entered.promise
  agent.stop(id)
  await agent.wait()
  ready.resolve()
  await worker.settle()
  assert.equal(store.messages(id)[0].run?.status, 'stopped')
  assert.equal(store.list(root).find((e) => e.seed)?.seed?.state, 'succeeded')
  assert.deepEqual(calls, ['plan'])
})
test('missing reference or failed image cannot silently turn into text-to-video', async (t) => {
  const { agent, store, calls, provider } = await fixture(t)
  const { id } = agent.send(store, [null, '使用 @未知.jpg', root, randomUUID()])
  await agent.wait()
  assert.equal(store.messages(id)[0].run?.stage, '未找到参考图')
  assert.deepEqual(calls, [])
  provider.image = async () => {
    throw Error('fixture failed')
  }
  agent.send(store, [id, '重新创作', root, randomUUID()])
  await agent.wait()
  assert.equal(store.messages(id)[1].run?.status, 'failed')
  assert.deepEqual(calls, ['plan'])
})

test('follow-up and file cards find renamed images by ID, scoped to their workspace', async (t) => {
  const next: CreativePlan = { ...plan, action: 'image' }
  const { store, db, agent, calls } = await fixture(t, next)
  const { id } = agent.send(store, [null, '画一幅图', root, randomUUID()])
  await agent.wait()
  const pic = store.messages(id)[0].run!.outputs[0]
  store.rename(pic.path, '新的 名字.jpg')
  store.upload(root, pic.path.split('/').at(-1)!, Buffer.from('different'))
  assert.equal(store.locate(pic.id)?.name, '新的 名字.jpg')
  assert.equal(new Storage(db, 'bob').locate(pic.id), null)
  Object.assign(next, { action: 'video', useLastImage: true, generateAudio: false, videoPrompt: '缓缓前推' })
  agent.send(store, [id, '用上一张图片生视频', root, randomUUID()])
  await agent.wait()
  const output = store.messages(id)[1].run!.outputs[0]
  assert.equal(store.mediaHistory(output.path).records[0].seed.references[0].path, '新的 名字.jpg')
  next.useLastImage = false
  agent.send(store, [id, '用 @「新的 名字.jpg」 再做一次', root, randomUUID()])
  await agent.wait()
  assert.equal(store.messages(id)[2].run?.status, 'completed')
  assert.deepEqual(calls, ['plan', 'image', 'plan', 'video:1:false', 'plan', 'video:1:false'])
})

test('partial filename queries, completed mentions, quoted names and email are distinguished', async () => {
  const { imageQuery, imageMentions } = await import('../src/core/creative.ts')
  for (const text of ['@晨', '用@晨', '用 @晨 湖']) {
    const query = imageQuery(text, text.length)
    assert.equal(query?.from, text.indexOf('@'))
    assert.equal(query?.value, text.split('@')[1])
  }
  for (const text of ['请用 @晨湖.jpg', '@「晨湖 · 关键帧.jpg」 ', 'contact@studio.com']) {
    assert.equal(imageQuery(text, text.length), undefined)
  }
  assert.deepEqual(imageMentions('用 @「晨湖 · 关键帧.jpg」 的颜色')[0].name, '晨湖 · 关键帧.jpg')
})
test('only public planner milestones are translated, never raw output or diagnostic text', async () => {
  const { plannerStage } = await import('../services/workspace/planner.ts')
  assert.equal(plannerStage({ type: 'turn.started' }), '正在构思')
  assert.equal(plannerStage({ type: 'error', message: 'Reconnecting... private info' }), '正在重新连接 Codex')
  assert.equal(plannerStage({ type: 'error', message: 'private info' }), undefined)
  assert.equal(plannerStage({ type: 'item.completed', item: { text: 'hidden' } }), undefined)
  assert.equal(plannerStage({ type: 'turn.completed' }), '正在整理方案')
})
test('live notifications reflect stored work, unsubscribing does not stop generation', async (t) => {
  const { agent, store } = await fixture(t)
  const stages: string[] = []
  const off = agent.subscribe(() => {
    stages.push(store.conversations()[0].activity!)
  })
  const { id } = agent.send(store, [null, '短片', root, randomUUID()])
  await agent.wait()
  assert.equal(stages[0], '正在准备会话')
  assert.ok(stages.includes('正在生成图片'))
  assert.ok(stages.includes('视频已提交，等待生成'))
  assert.equal(stages.at(-1), '创作完成')
  assert.equal(store.conversations()[0].action, 'sequence')
  const count = stages.length
  off()
  agent.send(store, [id, '新短片', root, randomUUID()])
  await agent.wait()
  assert.equal(stages.length, count)
  assert.equal(store.messages(id)[1].run?.status, 'completed')
})
test('two different explicit references never silently choose one', async (t) => {
  const { agent, store, calls } = await fixture(t)
  const { id } = agent.send(store, [null, '@图一.jpg 和 @图二.png 做视频', root, randomUUID()])
  await agent.wait()
  assert.deepEqual(calls, [])
  assert.equal(store.messages(id)[0].run?.stage, '需要选择参考图')
})

test('dropping a nested image keeps its ID across navigation and rejects another tenant’s ID', async (t) => {
  const { store, db, agent, calls } = await fixture(t, { ...plan, action: 'video' })
  const other = new Storage(db, 'bob')
  store.mkdir(root, 'frames')
  for (const [owner, dir] of [
    [store, root],
    [store, root + '/frames'],
    [other, root],
  ] as const)
    owner.upload(dir, '船.jpg', Buffer.from(dir))
  const file = store.resolve(root + '/frames/船.jpg').entry!
  const { id } = agent.send(store, [null, '用@「船.jpg」生成视频', root, randomUUID(), file.id])
  await agent.wait()
  const out = store.messages(id)[0].run!.outputs[0]
  assert.equal(store.mediaHistory(out.path).records[0].seed.references[0].path, 'frames/船.jpg')
  agent.send(store, [
    id,
    '用@「船.jpg」生成视频',
    root,
    randomUUID(),
    other.resolve(root + '/船.jpg').entry!.id,
  ])
  await agent.wait()
  assert.equal(store.messages(id)[1].run?.status, 'failed')
  assert.deepEqual(calls, ['plan', 'video:1:true'])
})

test('creative conversations belong to the selected root even when outputs are saved in a subfolder', async t => {
  const { store, agent } = await fixture(t)
  store.mkdir(root, '项目')
  const project = root + '/项目'
  store.mkdir(project, '分镜')
  const sub = project + '/分镜'
  const summary = agent.send(store, [null, '制作短片', sub, randomUUID(), null, project])
  assert.equal(summary.projectRoot, project)
  await agent.wait()
  assert.equal(store.conversations()[0].projectRoot, project)
  assert.throws(() => agent.send(store, [summary.id, '继续', root, randomUUID(), null, project]), /不在项目/)
  assert.throws(() => agent.send(store, [summary.id, '继续', root, randomUUID(), null, root]), /不属于当前项目/)
  assert.equal(store.messages(summary.id).length, 1)
})

test('cloud reply language is independent of stored text and only accepts known locales', async (t) => {
  const { store, agent, briefs } = await fixture(t, { ...plan, action: 'reply' })
  const text = '保留作品名称'
  const args = [null, text, root, randomUUID(), null, root]
  assert.throws(() => agent.send(store, [...args, 'not-a-locale']))
  const { id } = agent.send(store, [...args, 'zh-TW'])
  await agent.wait()
  assert.equal(briefs[0].replyLanguage, 'zh-TW')
  assert.equal(briefs[0].text, text)
  assert.equal(store.messages(id)[0].text, text)
})

test('named image references and output versioning avoid reading the entire directory', async t => {
  const { store, agent, briefs } = await fixture(t, { ...plan, action: 'image' })
  store.upload(root, '参考.png', Buffer.from('photo'))
  store.upload(root, '晨湖轻舟 · 关键帧.png', Buffer.from('old'))
  store.upload(root, '晨湖轻舟 · 关键帧-v2.png', Buffer.from('old'))
  store.list = () => assert.fail('a single reference must not hydrate the whole folder')
  const { id } = agent.send(store, [null, '请参考@「参考.png」绘制', root, randomUUID()])
  await agent.wait()
  assert.equal(briefs[0].reference, '参考.png')
  const run = store.messages(id)[0].run!
  assert.equal(run.status, 'completed')
  assert.equal(run.outputs.at(-1)?.path, root + '/晨湖轻舟 · 关键帧-v3.jpg')
  assert.equal(store.findChild(root,'目录/图.png'), undefined)
})
