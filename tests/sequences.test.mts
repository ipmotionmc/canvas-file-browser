import { Gateway } from '../src/main/media/providers/transport.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'
import { MediaService } from '../src/main/media/service.ts'
import { MediaError } from '../src/main/media/files.ts'
import { binary } from '../src/main/media/ffmpeg.ts'
import type { GenerationProvider } from '../src/main/media/providers/contracts.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { readSkillDocument } from '../src/core/skillDocument.ts'
import { timeline } from '../src/renderer/src/agent/timeline.ts'

const shot = (i: number) => ({
  image: { prompt: '画面 ' + i, outputPath: 'frame-' + i + '.png' },
  video: { prompt: '镜头 ' + i, outputPath: 'clip-' + i + '.mp4', durationSeconds: 5 },
})
const requestId = 'board-1'
const plan = { requestId, shots: [shot(1), shot(2), shot(3)] }
async function until(check: () => boolean) {
  for (let i = 0; i < 500 && !check(); i++) await delay(10)
  assert(check(), 'timed out waiting for workflow')
}
async function fixture(t: import('node:test').TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'canvas-sequence-')))
  const cwd = join(root, 'project')
  await fs.mkdir(cwd)
  const scope = { sessionId: 's', turnId: 'one', cwd }
  const images: string[] = [],
    videos: string[] = []
  const provider: GenerationProvider = {
    capabilities: () => ({ image: true, video: true, references: true }),
    image: async (input) => {
      images.push(input.outputPath)
      return { data: Buffer.from('jpeg'), mime: 'image/jpeg' }
    },
    video: async (input, refs) => {
      videos.push(input.outputPath)
      if (input.mode === 'reference') assert.equal(await fs.readFile(refs[0].path, 'utf8'), 'jpeg')
      return 'secret-provider-' + input.outputPath
    },
    poll: async () => ({ state: 'succeeded', url: 'https://example.test/private' }),
    download: async () => Buffer.from('video'),
  }
  const services = new Set<MediaService>()
  t.after(async () => {
    for (const service of services) await service.dispose()
    await fs.rm(root, { recursive: true, force: true })
  })
  async function start() {
    const media = new MediaService(join(root, 'state'), provider, { pollMs: 10 })
    services.add(media)
    await media.initialize()
    media.resumePendingVideos()
    return media
  }
  async function close(media: MediaService) {
    await media.dispose()
    services.delete(media)
  }
  const media = await start()
  return { services, scope, media, bridge: media.bridge(scope), provider, images, videos, start, close, root }
}

test('multiple shots keep two slots busy, restore provider handles and continue untouched steps once', async (t) => {
  const { scope, media, bridge, provider, images, videos, start, close } = await fixture(t)
  const polling = new Set<string>()
  const firstImages = Promise.withResolvers<void>()
  const generate = provider.image
  provider.image = async (...args) => {
    const result = await generate(...args)
    if (images.length >= 2) firstImages.resolve()
    await firstImages.promise
    return result
  }
  provider.poll = async (id) => {
    polling.add(id)
    return { state: 'running' }
  }
  const starts = await Promise.all([1, 2].map(() => bridge.call('media_sequence', plan)))
  assert(starts.every((r) => r.success))
  await until(() => polling.size === 2)
  assert.equal(videos.length, 2)
  assert(images.length >= 2)
  assert.equal((await bridge.call('media_sequence', { ...plan, shots: [shot(4)] })).success, false)
  assert.equal(
    (await media.bridge({ ...scope, sessionId: 'other' }).call('media_sequence_status', { requestId })).success,
    false
  )
  await close(media)
  const resumed = new Set<string>()
  provider.poll = async (id) => {
    resumed.add(id)
    return { state: 'succeeded', url: 'https://example.test/video' }
  }
  const again = await start()
  await again.settle()
  const next = again.bridge({ ...scope, turnId: 'two' })
  const result = await next.call('media_sequence_status', { requestId })
  assert.doesNotMatch(result.text, /secret-provider|https:/)
  const status = JSON.parse(result.text)
  assert.equal(status.state, 'succeeded', result.text)
  assert.equal(status.completed, 3)
  assert.equal(status.shots[0].image.outputPath, 'frame-1.jpg')
  assert.deepEqual(status.shots[0].video.references, ['frame-1.jpg'])
  assert.equal((await next.call('media_sequence', plan)).success, true)
  await again.settle()
  assert.deepEqual(
    images.sort(),
    plan.shots.map((s) => s.image.outputPath)
  )
  assert.deepEqual(
    videos.sort(),
    plan.shots.map((s) => s.video.outputPath)
  )
  assert.equal(resumed.size, 3)
  assert.equal((await fs.readdir(scope.cwd)).filter((n) => n.endsWith('.seed.json')).length, 6)
})

test('uncertain keyframe blocks only its own shot, including on restart', async (t) => {
  const { bridge, media, provider, videos, start, close, scope } = await fixture(t)
  let count = 0
  provider.image = async () => {
    count++
    throw new MediaError('未确认', true)
  }
  const args = { requestId, shots: [shot(1), { video: shot(2).video }] }
  assert((await bridge.call('media_sequence', args)).success)
  await media.settle()
  await close(media)
  const again = await start()
  await again.settle()
  const status = JSON.parse((await again.bridge(scope).call('media_sequence_status', { requestId })).text)
  const [card] = again.sequences.forSession(scope.sessionId, scope.cwd)
  assert.equal(card.board.shots[0].image?.state, 'interrupted')
  assert.equal(card.board.shots[0].video.state, 'blocked')
  assert.equal(card.board.shots[1].image, undefined)
  assert.equal(card.board.shots[1].video.state, 'succeeded')
  assert.doesNotMatch(JSON.stringify(card.board), /secret-provider|https:|prompt|画面 /)
  assert.equal(status.state, 'interrupted')
  assert.equal(status.completed, 1)
  assert.equal(count, 1)
  assert.deepEqual(videos, ['clip-2.mp4'])
})

test('explicit stop survives restart without cancelling the already submitted jobs', async (t) => {
  const { bridge, media, provider, images, videos, start, close } = await fixture(t)
  let submitted = 0
  const gate = Promise.withResolvers<void>()
  const generate = provider.image
  provider.image = async (...args) => {
    submitted++
    await gate.promise
    return generate(...args)
  }
  assert((await bridge.call('media_sequence', plan)).success)
  // A preparing job can still be stopped before the provider receives it.
  await until(() => submitted === 2)
  const result = await bridge.call('media_sequence_status', { requestId, stop: true })
  gate.resolve()
  await media.settle()
  assert.equal(JSON.parse(result.text).state, 'stopped')
  await close(media)
  const again = await start()
  await again.settle()
  assert.equal(images.length, 2)
  assert.deepEqual(videos, [])
})

test('batch rejects seed collisions and missing files before charging and pins later inputs', async (t) => {
  const { scope, media, bridge, provider, images, videos } = await fixture(t)
  const clash = { image: shot(1).image, video: { ...shot(1).video, outputPath: 'frame-1.mp4' } }
  for (const video of [clash, { video: { ...shot(1).video, prompt: '参考 @missing.png' } }]) {
    assert.equal((await bridge.call('media_sequence', { requestId, shots: [shot(2), video] })).success, false)
  }
  assert.equal(images.length, 0)
  const path = join(scope.cwd, 'asset.png')
  await fs.writeFile(path, 'original')
  const generate = provider.image
  provider.image = async (...args) => {
    await fs.writeFile(path, 'changed')
    return generate(...args)
  }
  const args = {
    requestId,
    shots: [{ image: shot(1).image, video: { ...shot(1).video, prompt: '参考 @asset.png' } }],
  }
  assert((await bridge.call('media_sequence', args)).success)
  await media.settle()
  const status = JSON.parse((await bridge.call('media_sequence_status', { requestId })).text)
  assert.equal(status.state, 'failed')
  assert.match(status.shots[0].video.error, /变化/)
  assert.equal(videos.length, 0)
})

const ffmpeg = await binary('ffmpeg').catch(() => null)
const ffprobe = await binary('ffprobe').catch(() => null)
test(
  'a finished Agent turn receives a single playable local film, including after reload',
  { skip: !ffmpeg || !ffprobe },
  async (t) => {
    const { services, scope, media, provider, root, start, videos } = await fixture(t)
    const poll = provider.poll
    const polling = new Set<string>()
    provider.poll = async (id) => {
      polling.add(id)
      return { state: 'running' }
    }
    const path = join(root, 'source.mp4')
    execFileSync(ffmpeg!, [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:size=128x160:rate=24',
      '-t',
      '5',
      '-an',
      '-c:v',
      'libx264',
      path,
    ])
    provider.download = async () => fs.readFile(path)
    const raw = await fs.readFile(new URL('../docs/skills/storyboard-production/SKILL.md', import.meta.url), 'utf8')
    const { title, instructions } = readSkillDocument(raw, 'production')
    const source = join(scope.cwd, '随手记录.csv')
    const brief = '色调,想法\n蓝,海边\n黄,黄昏'
    await fs.writeFile(source, brief)
    const runner = async (_exe, _session, prompt, sink, _signal, refs, bridge) => {
      assert.ok(prompt.includes(instructions))
      assert.equal(refs[0].path, source)
      const result = await bridge.call('media_sequence', {
        requestId,
        shots: [shot(1), shot(2)],
        film: { outputPath: '成片.mp4', aspectRatio: '1:1' },
      })
      sink.tool('start', 'media_sequence', result.text, 'completed')
      assert.equal(result.success, true)
    }
    async function open(service: MediaService) {
      const agent = new AgentService({
        directory: join(root, 'agent'),
        currentRoot: () => scope.cwd,
        media: service,
        emit: () => {},
        detect: async () => [{ provider: 'codex', available: true, executable: '/fake' }],
        runners: { codex: runner, claude: runner },
      })
      await agent.initialize()
      services.delete(service)
      return agent
    }
    const agent = await open(media)
    try {
      const session = await agent.create('codex', scope.cwd)
      await agent.send({
        sessionId: session.id,
        text: '根据这两行各生成关键帧和 5 秒视频，拼成预览',
        skill: { title, instructions },
        references: [{ name: '随手记录.csv', path: source, kind: 'file' }],
      })
      await until(() => session.status === 'completed')
      await until(() => polling.size === 2)
      const card = session.messages.find((m) => m.assemblyStep)
      assert.equal(card?.state, 'running')
      assert.equal(card?.assemblyStep?.board?.film?.phase, '等待镜头完成')
      assert.equal(card?.assemblyStep?.board?.shots.length, 2)
    } finally {
      await agent.dispose()
    }
    provider.poll = poll
    const recovered = await start()
    const resumed = await open(recovered)
    try {
      await recovered.settle()
      assert.equal(videos.length, 2)
      assert.equal(await fs.readFile(source, 'utf8'), brief)
      assert.deepEqual(resumed.snapshot().sessions[0].messages[0].skill, { title, instructions })
      const cards = resumed.snapshot().sessions[0].messages.filter((m) => m.assemblyStep)
      assert.equal(cards.length, 1)
      assert.equal(cards[0].state, 'completed', cards[0].text)
      assert.equal(cards[0].assemblyStep?.file?.path, join(scope.cwd, '成片.mp4'))
      assert.equal(cards[0].assemblyStep?.board?.film?.phase, '成片已保存')
      assert.equal(cards[0].assemblyStep?.board?.shots[0].name, 'clip-1.mp4')
      assert.equal(cards[0].assemblyStep?.board?.shots[0].durationSeconds, 5)
      const feed = timeline(resumed.snapshot().sessions[0].messages, scope.cwd)
      assert.equal(feed.rows.filter((row) => row.kind === 'media').length, 0)
      assert.equal(feed.jobs.size, 4)
      for (const [index, shot] of cards[0].assemblyStep.board.shots.entries()) {
        assert.equal(feed.jobs.get(shot.image.jobId)?.outputPath, 'frame-' + (index + 1) + '.jpg')
        assert.equal(feed.jobs.get(shot.video.jobId)?.outputPath, 'clip-' + (index + 1) + '.mp4')
        assert.equal(feed.jobs.get(shot.video.jobId)?.state, 'succeeded')
      }
      assert.equal(
        Number(
          execFileSync(ffprobe!, [
            '-v',
            'error',
            '-show_entries',
            'format=duration',
            '-of',
            'csv=p=0',
            join(scope.cwd, '成片.mp4'),
          ])
        ),
        10
      )
    } finally {
      await resumed.dispose()
    }
    const reload = await open(await start())
    try {
      const cards = reload.snapshot().sessions[0].messages.filter((m) => m.assemblyStep)
      assert.equal(cards.length, 1)
      assert.equal(cards[0].state, 'completed')
      assert.equal(cards[0].assemblyStep?.board?.shots[1].video.state, 'succeeded')
    } finally {
      await reload.dispose()
    }
  }
)

test('queued sequences reserve their turn budget and can be stopped from their own session after the runner exits', async (t) => {
  const { services, scope, media, provider, root, videos } = await fixture(t)
  const running = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const generate = provider.image
  provider.image = async (...args) => {
    running.resolve()
    await release.promise
    return generate(...args)
  }
  const runner = async (_exe, _session, _prompt, _sink, _signal, _refs, bridge) => {
    assert((await bridge.call('media_sequence', { requestId, shots: [1, 2, 3, 4, 5, 6].map(shot) })).success)
    await running.promise
    const extra = { requestId: 'more', shots: [{ video: shot(7).video }] }
    assert.equal((await bridge.call('media_sequence', extra)).success, false)
    assert.equal(
      (await bridge.call('media_generate_video', { ...shot(7).video, mode: 'text', requestId: 'other' })).success,
      false
    )
    const recent = await bridge.call('media_sequence_status', {})
    assert.deepEqual(JSON.parse(recent.text).sequences, [{ requestId, state: 'running', completed: 0, total: 6 }])
    assert.equal((await bridge.call('media_sequence_status', { stop: true })).success, false)
  }
  const agent = new AgentService({
    directory: join(root, 'agent'),
    currentRoot: () => scope.cwd,
    media,
    emit: () => {},
    detect: async () => [{ provider: 'codex', available: true, executable: '/fake' }],
    runners: { codex: runner, claude: runner },
  })
  await agent.initialize()
  services.delete(media)
  try {
    const session = await agent.create('codex', scope.cwd)
    await agent.send({ sessionId: session.id, text: '开始分镜', references: [] })
    await until(() => session.status === 'completed' || session.status === 'failed')
    assert.equal(session.status, 'completed', session.error)
    const card = session.messages.find((m) => m.assemblyStep?.sequenceId)
    assert.equal(card?.state, 'running')
    const other = await agent.create('codex', scope.cwd)
    const id = card!.assemblyStep!.sequenceId!
    await assert.rejects(() => agent.stopSequence(other.id, id))
    await agent.stopSequence(session.id, id)
    assert(card?.assemblyStep?.stopped)
    assert.equal(card?.assemblyStep?.board?.shots[2].video.state, 'stopped')
    assert.match(card!.text, /已停止/)
  } finally {
    release.resolve()
    await media.settle()
    await agent.dispose()
  }
  assert.equal(videos.length, 0)
})

test('an interrupted video links to its original resumable job and refreshing never submits a new video', async (t) => {
  const { media, scope, bridge, provider, videos } = await fixture(t)
  const poll = provider.poll
  provider.poll = async () => {
    throw new MediaError('查询中断')
  }
  assert((await bridge.call('media_sequence', { requestId, shots: [{ video: shot(1).video }] })).success)
  await media.settle()
  const [card] = media.sequences.forSession(scope.sessionId, scope.cwd)
  const slot = card.board.shots[0].video
  assert.equal(slot.state, 'interrupted')
  const [job] = media.viewsForSession(scope.sessionId, scope.cwd)
  assert.equal(job.jobId, slot.jobId)
  assert.equal(job.resumable, true)
  provider.poll = poll
  await media.resume(scope.cwd, job.jobId)
  await media.settle()
  const [updated] = media.sequences.forSession(scope.sessionId, scope.cwd)
  assert.equal(updated.board.shots[0].video.jobId, slot.jobId)
  assert.equal(updated.board.shots[0].video.state, 'succeeded')
  assert.equal(media.viewsForSession(scope.sessionId, scope.cwd)[0].resumable, undefined)
  assert.equal(videos.length, 1)
})

test('a four shot plan fits in a turn, reports remaining capacity and is idempotent', async t => {
  const { bridge, media, images, videos } = await fixture(t)
  const shots = [1,2,3,4].map(shot)
  for (let i=0;i<2;i++) assert.equal((await bridge.call('media_sequence',{requestId,shots})).success,true)
  assert.deepEqual(JSON.parse((await bridge.call('media_capabilities',{})).text).remaining,{images:2,videos:2,audio:6})
  const overflow = await bridge.call('media_sequence',{requestId:'overflow',shots:[5,6,7].map(shot)})
  assert.equal(overflow.success,false)
  assert.match(overflow.text,/剩余|还可/)
  assert.equal((await bridge.call('media_sequence',{requestId:'invalid',shots:[1,2,3,4,5,6,7].map(shot)})).success,false)
  await media.settle()
  assert.equal(images.length,4)
  assert.equal(videos.length,4)
  assert.equal(new Set(videos).size,4)
})

test('429 stops new submissions during Retry-After without resending the rejected seed', async t => {
  const { bridge, media, provider } = await fixture(t)
  const starts = new Map<string,number>()
  let submissions=0
  const gateway=new Gateway('https://example.test','mock',async()=>{
    submissions++
    return new Response(null,{status:429,headers:{'retry-after':'1'}})
  })
  const generate=provider.video
  provider.video=async (...args)=>{
    const name=args[0].outputPath
    assert.ok(!starts.has(name))
    starts.set(name,Date.now())
    if (starts.size===1) await gateway.json('/video',{}, {submission:true})
    return generate(...args)
  }
  const shots=[1,2,3,4].map(i=>({video:shot(i).video}))
  const result=await bridge.call('media_sequence',{requestId,shots})
  assert.equal(result.success,true,result.text)
  await until(()=>submissions===1)
  await delay(120)
  const status=async()=>JSON.parse((await bridge.call('media_sequence_status',{requestId})).text)
  assert.equal((await status()).retryAfterSeconds,1)
  assert.ok(starts.size<=2)
  await until(()=>starts.size===4)
  await media.settle()
  assert.ok([...starts.values()][2]-[...starts.values()][0]>=950)
  assert.equal(submissions,1)
  assert.equal((await status()).completed,3)
})
