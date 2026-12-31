import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { defaultModel, mediaModels, modelIssue, modelReferenceIssue } from '../src/core/mediaModels.ts'
import { encodeSeed, seedCard, seedSchema } from '../src/core/seed.ts'
import { CloudMediaProvider } from '../src/main/media/provider.ts'
import { validateReferences } from '../src/main/media/files.ts'
import { fit, parametersOf, ratioOf, referenceIssue, referenceLimit, rememberedSettings } from '../src/renderer/src/workbench/generation.ts'
import { MediaService } from '../src/main/media/service.ts'
import { rejectionReason } from '../src/main/media/providers/rejection.ts'
import { seedAspect } from '../src/renderer/src/canvas/mediaGeometry.ts'

const base = { format: 'canvas-file-browser/media-seed', version: 1, seedId: '7f1d1c0e-3c53-4a54-9c1b-0a7f3a3f7c11', prompt: '湖', references: [] }
const video = (parameters: object, more = {}) => seedSchema.safeParse({ ...base, kind: 'video', model: 'seedance-2.0', outputName: 'a.mp4',
  parameters: { aspectRatio: '16:9', resolution: '720p', mode: 'text', durationSeconds: 5, generateAudio: true, ...parameters }, ...more })
const picture = (path: string) => ({ path, kind: 'image' as const })

test('new options extend seeds without changing the encoding of existing ones', () => {
  const old = '{"format":"canvas-file-browser/media-seed","version":1,"seedId":"7f1d1c0e-3c53-4a54-9c1b-0a7f3a3f7c11","prompt":"湖","references":[],"kind":"video","model":"seedance-2.0","parameters":{"aspectRatio":"16:9","resolution":"720p","mode":"text","durationSeconds":5,"generateAudio":true},"outputName":"a.mp4"}'
  assert.deepEqual(JSON.parse(encodeSeed(JSON.parse(old))), JSON.parse(old))
  assert.ok(seedSchema.safeParse({ ...base, kind: 'audio', model: 'unconfigured', outputName: 'a.m4a', parameters: { durationSeconds: 8 } }).success)
  assert.ok(video({ resolution: '4k', aspectRatio: 'auto', durationSeconds: -1, returnLastFrame: true }).success)
  assert.ok(video({ mode: 'frames' }, { references: [picture('a.png'), picture('b.png')] }).success)
  for (const refs of [[], [picture('a.png'), picture('b.png'), picture('c.png')], [picture('a.png'), { path: 'b.mp4', kind: 'video' }]])
    assert.ok(!video({ mode: 'frames' }, { references: refs }).success)
  assert.ok(!video({ resolution: '1080p' }, { model: 'seedance-2.0-fast' }).success)
  assert.match(modelIssue('seedance-2.0-fast', { size: '1080p' })!, /Fast 不支持 1080p/)
  const card = seedCard(video({ aspectRatio: 'auto', durationSeconds: -1 }).data!)
  assert.deepEqual([card.aspectRatio, card.spec], [undefined, '自动时长'])
  assert.equal(seedAspect('image', '1:8'), 1 / 8)
})

test('audio seeds accept one picture, or recordings with one clip', () => {
  const audio = (references: object[], outputName = 'a.mp3') => seedSchema.safeParse({ ...base, references, kind: 'audio', model: 'seed-audio-1.5', outputName, parameters: { speechRate: 20 } }).success
  assert.ok(audio([]))
  assert.ok(audio([picture('a.png')]))
  assert.ok(audio([{ path: 'a.mp4', kind: 'video' }, { path: 'a.wav', kind: 'audio' }]))
  assert.ok(!audio([picture('a.png'), { path: 'a.wav', kind: 'audio' }]))
  assert.ok(!audio([], 'a.m4a'))
})

async function setup(t: import('node:test').TestContext, reply: (path: string, body: any) => unknown) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'media-models-'))), cwd = join(root, 'project')
  await fs.mkdir(cwd)
  const calls: { path: string; body: any }[] = []
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000002000000020008020000007b1a43ad', 'hex')
  const request = (async (url: string, init: RequestInit = {}) => {
    const path = String(url).replace(/^https:\/\/[^/]+/, ''), body = init.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, body })
    if (String(url).startsWith('https://cdn.')) {
      assert.equal(new Headers(init.headers).get('authorization'), null)
      return new Response(path.endsWith('.mp4') ? Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom0000')]) : png)
    }
    const value = reply(path, body)
    return value instanceof Response ? value : Response.json(value)
  }) as typeof fetch
  const provider = new CloudMediaProvider({ imageProvider: 'novita', videoProvider: 'ppio', novita: 'n', ppio: 'p' }, request,
    { stage: async () => ({ url: 'https://store.test/ref', cleanup: async () => {} }) })
  const service = new MediaService(join(root, 'jobs'), provider, { pollMs: 1 })
  await service.initialize()
  t.after(async () => { await service.dispose(); await fs.rm(root, { recursive: true, force: true }) })
  const bridge = service.bridge({ cwd, sessionId: 's', turnId: 't' })
  const run = async (tool: string, input: object) => {
    const job = JSON.parse((await bridge.call(tool, input)).text)
    return job.jobId ? JSON.parse((await bridge.call('media_job_status', { jobId: job.jobId, waitSeconds: 5 })).text) : job
  }
  return { cwd, calls, run, png, service }
}

test('image options reach the gateway and a linked answer is downloaded', async t => {
  const { cwd, calls, run, png } = await setup(t, () => ({ candidates: [{ content: { parts: [{ text: '', fileData: null },
    { inlineData: null, fileData: { mimeType: 'image/png', fileUri: 'https://cdn.test/out.png?sig=1' } }] } }] }))
  const job = await run('media_generate_image', { requestId: 'a', prompt: '海报', outputPath: 'a.png', aspectRatio: 'auto', imageSize: '512', thinking: true, search: true })
  assert.equal(job.state, 'succeeded', job.error)
  assert.deepEqual(await fs.readFile(join(cwd, 'a.png')), png)
  const { generationConfig, tools } = calls[0].body
  assert.deepEqual(generationConfig.imageConfig, { imageSize: '512' })
  assert.deepEqual(generationConfig.thinkingConfig, { thinkingLevel: 'HIGH' })
  assert.deepEqual(tools, [{ googleSearch: {} }])
})

test('frames, variants and the last frame reach Seedance, and the picture is saved beside the film', async t => {
  const { cwd, calls, run, png } = await setup(t, (path, body) => path.includes('CreateAsset') ? { Result: { Id: 'x' } }
    : path.includes('GetAsset') ? { Result: { Status: 'Active' } } : body ? { id: 'task' }
      : { status: 'succeeded', content: { video_url: 'https://cdn.test/v.mp4', last_frame_url: 'https://cdn.test/last.png' } })
  await fs.writeFile(join(cwd, '开.png'), png)
  await fs.writeFile(join(cwd, '合.png'), png)
  const job = await run('media_generate_video', { requestId: 'a', prompt: '从 @开.png 推到 @合.png', mode: 'frames', references: ['开.png', '合.png'], model: 'seedance-2.0-fast',
    durationSeconds: -1, aspectRatio: 'auto', resolution: '480p', returnLastFrame: true, outputPath: '镜头.mp4' })
  assert.equal(job.state, 'succeeded', job.error)
  assert.match(job.phase, /尾帧已另存/)
  assert.deepEqual([job.model, job.aspectRatio], ['seedance-2.0-fast', undefined])
  assert.deepEqual(await fs.readFile(join(cwd, '镜头-尾帧.png')), png)
  const { content, ...body } = calls.find(c => c.body?.content)!.body
  assert.deepEqual(body, { model: 'doubao-seedance-2-0-fast-260128', ratio: 'adaptive', duration: -1, resolution: '480p', generate_audio: true, watermark: false, return_last_frame: true })
  assert.deepEqual(content.slice(1).map((c: any) => c.role), ['first_frame', 'last_frame'])
  assert.match(content[0].text, /从 the first frame 推到 the last frame/)
  assert.match((await run('media_generate_video', { requestId: 'b', prompt: 'x', mode: 'text', model: 'seedance-2.0-mini', durationSeconds: 5, resolution: '1080p', outputPath: 'b.mp4' })).error, /不支持 1080p/)
})

test('moderation is explained without repeating upstream text', async t => {
  assert.match(rejectionReason('OutputVideoSensitiveContentDetected')!, /生成结果/)
  assert.match(rejectionReason('InputImageSensitiveContentDetected.PrivacyInformation')!, /肖像/)
  assert.equal(rejectionReason('InternalError'), undefined)
  let status = 'failed'
  const { run } = await setup(t, (path, body) => body ? status === 'reject'
    ? Response.json({ error: { code: 'InputTextSensitiveContentDetected.PolicyViolation', message: 'secret text' } }, { status: 400 }) : { id: 'task' }
    : { status, error: { code: 'OutputVideoSensitiveContentDetected', message: 'secret text' } })
  const failed = await run('media_generate_video', { requestId: 'a', prompt: 'x', mode: 'text', durationSeconds: 5, outputPath: 'a.mp4' })
  assert.deepEqual([failed.state, failed.error], ['failed', '生成结果未通过内容审核，请调整提示词后重新生成'])
  status = 'reject'
  const rejected = await run('media_generate_video', { requestId: 'b', prompt: 'x', mode: 'text', durationSeconds: 5, outputPath: 'b.mp4' })
  assert.deepEqual([rejected.state, rejected.error], ['failed', '内容可能涉及版权限制，请调整提示词或参考素材'])
  const audio = await run('media_generate_audio', { requestId: 'c', prompt: 'x', outputPath: 'c.mp3' })
  assert.match(audio.error, /尚未配置|未在当前生成服务启用/)
})

test('every model is offered by at least one gateway and has usable limits', () => {
  for (const model of mediaModels) {
    assert.ok(Object.keys(model.upstream).length, model.id)
    assert.ok(model.sizes.length)
  }
  // The Go service reads its default from the catalog.
  assert.deepEqual(Object.fromEntries(mediaModels.filter(m => m.default).map(m => [m.kind, m.id])), defaultModel)
})

test('the 2.5 and 2.6 families follow their own limits', () => {
  const model = 'seedance-2.6', clip = (i: number) => ({ path: i + '.mp4', kind: 'video' }), pictures = Array.from({ length: 30 }, (_, i) => picture(i + '.png'))
  assert.ok(video({ mode: 'reference', durationSeconds: 30 }, { model, references: [...pictures, ...Array.from({ length: 10 }, (_, i) => clip(i))] }).success)
  assert.ok(video({ mode: 'reference' }, { model, references: [{ path: 'a.mp3', kind: 'audio' }] }).success)
  assert.ok(video({ mode: 'frames', aspectRatio: 'auto' }, { model, references: [picture('a.png')] }).success)
  assert.ok(!video({ mode: 'frames' }, { model, references: [picture('a.png')] }).success)
  assert.ok(!video({ resolution: '480p' }, { model }).success)
  assert.ok(!video({ durationSeconds: 31 }, { model }).success)
  // The older models keep theirs.
  const older = 'seedance-2.0'
  assert.ok(!video({ durationSeconds: 16 }, { model: older }).success)
  assert.ok(!video({ mode: 'reference' }, { model: older, references: pictures.slice(0, 10) }).success)
  assert.ok(!video({ mode: 'reference' }, { model: older, references: [{ path: 'a.mp3', kind: 'audio' }] }).success)
  assert.match(modelReferenceIssue('seedance-2.5-flash', 'reference', pictures.map(() => 'image'))!, /最多引用 10 份图片/)
  const file = { path: '', relativePath: 'a.mp4', mime: 'video/mp4', kind: 'video' as const, bytes: 1, duration: 25, width: 4096, height: 2160 }
  const gateway = { minPixels: 407696, maxPixels: 8295044 }
  assert.doesNotThrow(() => validateReferences('video', [file], 'reference', gateway, model))
  assert.throws(() => validateReferences('video', [file], 'reference', gateway, older), /2–15 秒/)
  assert.throws(() => validateReferences('video', [{ ...file, duration: 10 }], 'reference', gateway, older), /过高/)
  assert.doesNotThrow(() => validateReferences('audio', [{ ...file, width: 1920, height: 1080 }]))
  assert.throws(() => validateReferences('audio', [{ ...file, width: 2560, height: 1440 }]), /过高/)
  assert.throws(() => validateReferences('video', [file, file], 'reference', gateway, model), /总时长不超过 30 秒/)
})

test('the composer fits its choices to the model without losing them', () => {
  const settings = { ...rememberedSettings().video, model: 'seedance-2.6', ratio: '9:16', seconds: 30, size: '1080p' }
  assert.equal(ratioOf('video', settings), '9:16')
  assert.equal(ratioOf('frames', settings), 'auto')
  assert.equal(parametersOf('frames', settings, 1).aspectRatio, 'auto')
  assert.equal(ratioOf('frames', { ...settings, model: 'seedance-2.0' }), '9:16')
  const older = fit({ ...settings, model: 'seedance-2.0-fast' })
  assert.deepEqual([older.seconds, older.size], [15, '720p'])
  assert.deepEqual([referenceLimit('video', 'seedance-2.6'), referenceLimit('video', 'seedance-2.0'), referenceLimit('frames', 'seedance-2.6')], [50, 15, 2])
  const refs = Array.from({ length: 12 }, () => ({ kind: 'image' as const }))
  assert.equal(referenceIssue('video', refs, 'seedance-2.6'), undefined)
  assert.match(referenceIssue('video', refs, 'seedance-2.0')!, /最多引用 9 份/)
})

test('a fixed shape rules out editing a clip, an adaptive one leaves the task to the model', async t => {
  const { cwd, calls, run, png } = await setup(t, (path, body) => path.includes('CreateAsset') ? { Result: { Id: 'x' } }
    : path.includes('GetAsset') ? { Result: { Status: 'Active' } } : body ? { id: 'task' } : { status: 'failed', error: { code: 'InvalidParameter.TaskTypeConstraint' } })
  await fs.writeFile(join(cwd, 'a.png'), png)
  const common = { model: 'seedance-2.5', durationSeconds: 30 }
  const failed = await run('media_generate_video', { ...common, requestId: 'a', prompt: '推近', mode: 'frames', references: ['a.png'], outputPath: 'a.mp4' })
  assert.match(failed.error, /画幅改为自适应/)
  const sent = calls.find(c => c.body?.content)!.body
  assert.deepEqual([sent.model, sent.ratio, sent.duration, sent.omni_reference_task_type], ['doubao-seedance-2-5-260628', 'adaptive', 30, undefined])
  assert.match((await run('media_generate_video', { ...common, requestId: 'b', prompt: '推近', mode: 'frames', references: ['a.png'], aspectRatio: '16:9', outputPath: 'b.mp4' })).error, /跟随首帧/)
  assert.match((await run('media_generate_video', { ...common, model: 'seedance-2.6', requestId: 'c', prompt: 'x', mode: 'text', outputPath: 'c.mp4' })).error, /未在当前生成服务启用/)
  const { Seedance } = await import('../src/main/media/providers/seedance.ts')
  for (const [aspectRatio, id, expected] of [['16:9', 'seedance-2.5', 'reference'], ['auto', 'seedance-2.5', undefined], ['16:9', 'seedance-2.0', undefined]] as const) {
    let body: any
    const gateway = { json: async (path: string, value: any) => path.includes('CreateAsset') ? { Result: { Id: 'x' } } : path.includes('GetAsset') ? { Result: { Status: 'Active' } } : (body = value, { id: 'task' }) }
    const store = { stage: async () => ({ url: 'https://store.test/ref', cleanup: async () => {} }) }
    await new Seedance(gateway as any, 'ppio', store).video({ requestId: 'x', prompt: 'x', mode: 'reference', model: id, aspectRatio, durationSeconds: 5, outputPath: 'x.mp4' },
      [{ path: join(cwd, 'a.png'), relativePath: 'v.mp4', mime: 'video/mp4', kind: 'video', bytes: 1 }], () => {})
    assert.equal(body.omni_reference_task_type, expected)
  }
})
