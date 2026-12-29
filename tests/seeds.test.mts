import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  seedFormat,
  nextSeedName,
  nodeName,
  promptName,
  seedSchema,
  projectSeeds,
  sourceRecordIndex,
  seedCard,
  encodeSeed,
  promptReferences,
  referenceLabel,
  referenceName,
  replaceReference,
  type Seed,
} from '../src/core/seed.ts'
import { CLOUD_ROOT } from '../src/core/cloud.ts'
import { Storage, openStore } from '../services/workspace/storage.ts'
import { MediaService } from '../src/main/media/service.ts'
import { digest, readSeed, saveSeed } from '../src/main/media/seeds.ts'
import type { GenerationProvider } from '../src/main/media/provider.ts'
import type { Entry } from '../src/core/types.ts'

const picture = (): Seed => ({
  format: seedFormat,
  version: 1,
  kind: 'image',
  model: 'nano-banana-2',
  seedId: randomUUID(),
  prompt: '湖畔晨光',
  references: [{ path: 'ref.png', kind: 'image', purpose: '色调' }],
  outputName: '湖畔.png',
  parameters: { imageSize: '2K', aspectRatio: '16:9' },
})
const fake = (): GenerationProvider => ({
  capabilities: () => ({ image: true, video: true, references: true }),
  image: async () => ({ mime: 'image/jpeg', data: Buffer.from('generated') }),
  video: async () => 'hidden',
  poll: async () => ({ state: 'succeeded', url: 'unused' }),
  download: async () => Buffer.from('movie'),
})
async function setup(t: import('node:test').TestContext, pollMs?: number) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'seeds-')))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const cwd = join(dir, 'project'),
    state = join(dir, 'state')
  await fs.mkdir(cwd)
  await fs.writeFile(join(cwd, 'ref.png'), 'source-v1')
  const provider = fake(),
    media = new MediaService(state, provider, { pollMs })
  await media.initialize()
  return { cwd, state, media, provider }
}
test('seed schema accepts the published examples, but rejects untrusted fields and traversal', async () => {
  for (const file of await fs.readdir('docs/media-seeds/examples'))
    seedSchema.parse(JSON.parse(await fs.readFile('docs/media-seeds/examples/' + file, 'utf8')))
  for (const patch of [
    { outputName: '../result.png' },
    { outputName: '.png' },
    { execute: true },
    { key: 'private' },
    { prompt: ' ' },
    { references: [{ path: 'dir/../x.png', kind: 'image' }] },
  ]) {
    assert.equal(seedSchema.safeParse({ ...picture(), ...patch }).success, false)
  }
})
test('identical media bytes open the paired seed recipe, with latest-first fallback for copies', () => {
  const records = [picture(), picture()].map((seed, i) => ({
    id: String(i), seed, manual: false, outputName: seed.outputName, at: 100 - i,
  }))
  const seed = records[1].seed
  const draft: Entry = { id: 'draft', kind: 'file', path: '/a.seed.json', name: 'a.seed.json', size: 10, mtime: 1,
    seed: { ...seedCard(seed), state: 'succeeded', result: seed.outputName } }
  const [result] = projectSeeds([draft, { id: 'output', kind: 'file', path: '/' + seed.outputName,
    name: seed.outputName, fileType: 'image', size: 10, mtime: 1 }])
  assert.equal(sourceRecordIndex(records, result.seedSlot?.seedId), 1)
  assert.equal(sourceRecordIndex(records, seed.seedId.toUpperCase()), 1)
  assert.equal(sourceRecordIndex(records), 0)
  assert.equal(sourceRecordIndex(records, randomUUID()), 0)
})

test('new versions skip occupied seed and media names', () => {
  const siblings = [{ name: '景色-v2.seed.json' }, { name: '景色-v3.webp' }]
  assert.equal(nextSeedName('景色.png', siblings), '景色-v4')
  assert.equal(nextSeedName('景色-v2.png', siblings), '景色-v4')
})
test('a new node is named from its prompt, or numbered, and never takes a name in use', () => {
  const entries = [{ name: '图片 1.png' }, { name: '图片 2.seed.json' }, { name: '雾中白鹭.mp4' }]
  assert.equal(nodeName('图片', '', entries), '图片 3')
  assert.equal(nodeName('视频', '', entries), '视频 1')
  assert.equal(nodeName('图片', promptName('雾中白鹭，低空掠过'), entries), '雾中白鹭-v2')
  assert.equal(nodeName('图片', 'v1.2', []), 'v1.2')
  assert.equal(promptName('@「素材/参考.png」 ../远山/近水。黄昏'), '远山 近水')
  assert.equal(promptName('@「素材/参考.png」'), '')
})
test('a failed node tries again in place, and nothing else can', async (t) => {
  const { cwd, media, provider } = await setup(t)
  let calls = 0
  provider.image = async () => {
    if (!calls++) throw Error('provider declined')
    return { mime: 'image/png', data: Buffer.from('second try') }
  }
  const seed = picture(), path = await saveSeed(cwd, cwd, seed)
  const next = { ...seed, seedId: randomUUID(), prompt: '湖畔暮色' }
  await assert.rejects(media.renewSeed(cwd, path, seed, next), /只有生成失败/)
  await media.submitSeed(cwd, path, seed)
  await media.settle()
  await assert.rejects(media.updateSeed(cwd, path, seed, { ...seed, prompt: '改写' }), /已提交/)
  await assert.rejects(media.renewSeed(cwd, path, seed, { ...next, seedId: seed.seedId }), /已经生成过/)
  await assert.rejects(media.renewSeed(cwd, path, seed, { ...next, outputName: '别处.png' }), /不能在这里修改/)
  await media.renewSeed(cwd, path, seed, next)
  assert.deepEqual(await readSeed(cwd, path), next)
  const entry = async () => {
    const stat = await fs.stat(path)
    const [card] = await media.cards(cwd, [{ id: stat.dev + '-' + stat.ino, kind: 'file', name: '湖畔.seed.json', path, size: stat.size, mtime: stat.mtimeMs }])
    return card.seed!
  }
  assert.equal((await entry()).state, 'draft')
  await media.submitSeed(cwd, path, next)
  await media.settle()
  assert.equal((await entry()).state, 'succeeded')
  assert.equal(await fs.readFile(join(cwd, '湖畔.png'), 'utf8'), 'second try')
  await assert.rejects(media.renewSeed(cwd, path, next, { ...next, seedId: randomUUID() }), /只有生成失败/)
})
test('a renamed node passes its new name on to the result', async (t) => {
  const { cwd, media } = await setup(t)
  const seed = picture(), path = join(cwd, '清晨.seed.json')
  await fs.rename(await saveSeed(cwd, cwd, seed), path)
  await assert.rejects(media.updateSeed(cwd, path, seed, { ...seed, outputName: '黄昏.png' }), /不能在这里修改/)
  await media.updateSeed(cwd, path, seed, { ...seed, outputName: '清晨.png' })
  assert.equal((await readSeed(cwd, path)).outputName, '清晨.png')
})
test('desktop draft edits serialize, reject stale writes, and preserve attached recipes', async (t) => {
  const { cwd, media } = await setup(t)
  const seed = picture(),
    path = await saveSeed(cwd, cwd, seed)
  const next = { ...seed, prompt: '晚霞' }
  await assert.rejects(media.updateSeed(cwd, path, seed, { ...next, seedId: randomUUID() }), /不能在这里修改/)
  const [a, b] = await Promise.allSettled([
    media.updateSeed(cwd, path, seed, next),
    media.updateSeed(cwd, path, seed, { ...seed, prompt: '雾' }),
  ])
  assert.equal(a.status, 'fulfilled')
  assert.equal(b.status, 'rejected')
  assert.deepEqual(await readSeed(cwd, path), next)
  await fs.writeFile(join(cwd, seed.outputName), 'ok')
  await media.archive.attach(cwd, path, next)
  await assert.rejects(media.submitSeed(cwd, path, next), /已经生成过/)
  await fs.writeFile(join(cwd, seed.outputName), 'different')
  await assert.rejects(media.archive.attach(cwd, path, next), /已经生成过/)
  await fs.unlink(join(cwd, seed.outputName))
  await assert.rejects(media.updateSeed(cwd, path, next, seed), /已经生成过/)
  assert.deepEqual(await readSeed(cwd, path), next)
})
test('cloud drafts keep the entry identity and reject stale, cross-account and linked writes', () => {
  const db = openStore(':memory:')
  try {
    const a = new Storage(db, 'a'),
      b = new Storage(db, 'b')
    const seed = picture(),
      path = a.saveSeed(CLOUD_ROOT, seed),
      next = { ...seed, prompt: '夜色' }
    const before = a.list(CLOUD_ROOT).find((e) => e.path === path)!
    assert.throws(() => b.updateSeed(path, seed, next))
    assert.throws(() => a.updateSeed(path, seed, { ...next, outputName: 'new.png' }), /不能在这里修改/)
    assert.equal(a.updateSeed(path, seed, next), path)
    assert.throws(() => a.updateSeed(path, seed, seed), /已在别处修改/)
    const after = a.list(CLOUD_ROOT).find((e) => e.path === path)!
    assert.equal(after.id, before.id)
    assert.ok(after.mtime > before.mtime)
    assert.equal(after.seed?.promptPreview, next.prompt)
    a.upload(CLOUD_ROOT, 'ref.png', Buffer.from('ref'))
    a.upload(CLOUD_ROOT, seed.outputName, Buffer.from('output'))
    a.attachSeed(path, next)
    a.trash(CLOUD_ROOT + '/' + seed.outputName)
    assert.throws(() => a.updateSeed(path, next, seed), /已经生成过/)
    a.upload(CLOUD_ROOT, seed.outputName, Buffer.from('second'))
    assert.throws(() => a.attachSeed(path, next), /已经生成过/)
    assert.equal(a.list(CLOUD_ROOT).find((e) => e.path === path)?.seed?.state, 'used')
  } finally {
    db.close()
  }
})
test('paid seed replay shares one admission and immutable reference bytes, including after restart', async (t) => {
  const { cwd, media, provider, state } = await setup(t)
  const s = picture(),
    path = await saveSeed(cwd, cwd, s)
  await assert.rejects(saveSeed(cwd, cwd, s))
  let calls = 0
  provider.image = async (_input, refs) => {
    calls++
    assert.equal(refs[0].purpose, '色调')
    await fs.writeFile(join(cwd, 'ref.png'), 'source-v2')
    assert.equal(await fs.readFile(refs[0].path, 'utf8'), 'source-v1')
    return { mime: 'image/jpeg', data: Buffer.from('same') }
  }
  const draft: Entry = { name: '湖畔.seed.json', id: 'seed', path, size: 100, mtime: 1, kind: 'file', fileType: 'text' }
  assert.equal((await media.cards(cwd, [draft]))[0].seed?.state, 'draft')
  assert.equal(calls, 0)
  await assert.rejects(media.submitSeed(cwd, path, { ...s, prompt: 'different' }))
  const [a, b] = await Promise.all([media.submitSeed(cwd, path, s), media.submitSeed(cwd, path, s)])
  assert.equal(a.jobId, b.jobId)
  await assert.rejects(media.updateSeed(cwd, path, s, { ...s, prompt: 'new' }), /已提交/)
  await media.settle()
  const out = { ...draft, name: '湖畔.jpg', id: 'output', fileType: 'image' as const, path: join(cwd, '湖畔.jpg') }
  const jobs = media.projectJobs(cwd)
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].outputPath, out.path)
  assert.equal(jobs[0].seedPath, path)
  assert.deepEqual(media.projectJobs(join(cwd, 'another')), [])
  const entries = await media.cards(cwd, [out, draft])
  assert.equal(draft.seed?.state, 'succeeded')
  assert.equal(projectSeeds(entries)[0].seedSlot?.id, 'seed')
  assert.deepEqual(projectSeeds(entries)[0].generationRefs, [
    { path: 'ref.png', kind: 'image', hash: digest('source-v1') },
  ])
  assert.equal(projectSeeds(entries).length, 1)
  const moved = join(cwd, 'moved.jpg')
  await fs.rename(out.path, moved)
  const restarted = new MediaService(state, provider)
  await restarted.initialize()
  assert.equal((await restarted.submitSeed(cwd, path, s)).state, 'succeeded')
  const renamed = join(cwd, 'copy.seed.json')
  await fs.copyFile(path, renamed)
  await assert.rejects(restarted.submitSeed(cwd, renamed, s), /已经生成过/)
  assert.equal(calls, 1)
  const { records, hash } = await restarted.archive.history(cwd, moved)
  assert.equal(hash, digest('same'))
  assert.equal(records[0].seed.prompt, s.prompt)
  assert.equal(records[0].seed.references[0].expectedHash, digest('source-v1'))
  const { listDir } = await import('../src/main/localSource.ts')
  const outputs = (await listDir(cwd)).filter(e => e.path === moved)
  assert.deepEqual((await restarted.cards(cwd, outputs))[0].generationRefs, projectSeeds(entries)[0].generationRefs)
  assert.equal((await restarted.archive.snapshot(cwd, a.jobId, 0)).toString(), 'source-v1')
  await fs.writeFile(moved, 'overwritten')
  assert.equal((await restarted.archive.history(cwd, moved)).records.length, 0)
  await assert.rejects(restarted.archive.snapshot(join(cwd, 'elsewhere'), a.jobId, 0))
})
test('prompt links use full paths and ignore ambiguous or partial filenames', () => {
  const refs = ['湖面/ref.png', '山林/ref.png', '画面/[光]+.jpg', '云/cat.png'].map((path) => ({
    path,
    kind: 'image' as const,
  }))
  const mixed = [
    refs[0],
    { kind: 'video' as const, path: 'wave.mp4' },
    refs[3],
    { kind: 'audio' as const, path: 'a.wav' },
  ]
  assert.deepEqual(
    mixed.map((_, i) => referenceLabel(mixed, i)),
    ['图片 1', '视频 1', '图片 2', '音频 1']
  )
  const text = '按@「山林/ref.png」的构图和 `湖面/ref.png` 的色调，参考[光]+.jpg。ref.png 和 bobcat.png 不能猜。'
  assert.deepEqual(
    promptReferences(text, refs).map((m) => [text.slice(m.start, m.end), m.index]),
    [
      ['@「山林/ref.png」', 1],
      ['`湖面/ref.png`', 0],
      ['[光]+.jpg', 2],
    ]
  )
  assert.deepEqual(promptReferences('参考@「其他/未绑定.png」', refs), [])
})
test('filename mentions include the @ in a single token and disambiguate duplicates with directories', () => {
  const refs = ['甲/山林.png', '乙/山林.png', '片头/风声 01.wav'].map((path, i) =>
    ({ path, kind: i === 2 ? 'audio' as const : 'image' as const }))
  assert.deepEqual(refs.map((_, i) => referenceName(refs, i)), ['甲/山林.png', '乙/山林.png', '风声 01.wav'])
  const prompt = '按@甲/山林.png的色调，配合@风声 01.wav。@山林.png 和 @甲/山林.png.bak 不匹配'
  assert.deepEqual(promptReferences(prompt, refs).map(m => [prompt.slice(m.start, m.end), m.index]),
    [['@甲/山林.png', 0], ['@风声 01.wav', 2]])
  const changed = replaceReference(prompt, refs, 0, '春天/森林.png')
  assert.ok(changed.prompt.startsWith('按@「春天/森林.png」的色调'))
  assert.equal(referenceName([...refs].reverse(), 0), '风声 01.wav')
})
test('replace keeps order and purpose, rewrites matched mentions only and releases the old hash', () => {
  const original = picture().references[0]
  const refs = [
    { ...original, expectedHash: digest('original') },
    { ...original, path: 'alt/ref.png' },
  ]
  const prompt = '@「ref.png」色彩，保留@「alt/ref.png」和 myref.png，光线参考@「ref.png」。'
  const changed = replaceReference(prompt, refs, 0, 'new/light.png')
  assert.equal(changed.prompt, '@「new/light.png」色彩，保留@「alt/ref.png」和 myref.png，光线参考@「new/light.png」。')
  assert.deepEqual(changed.references, [{ path: 'new/light.png', kind: 'image', purpose: '色调' }, refs[1]])
  assert.ok(refs[0].expectedHash)
  assert.throws(() => replaceReference(prompt, refs, 0, 'alt/ref.png'))
})
test('canvas summaries are bounded and pinned references never use live previews', () => {
  const s = picture()
  s.prompt = '参考@「ref.png」的色调'
  assert.equal(seedCard(s).promptPreview, '参考@ref.png的色调')
  s.prompt = '清晨\n\n 山林' + '光'.repeat(200)
  const card = seedCard(s, 'project')
  assert.equal(card.coverPath, 'project/ref.png')
  assert.deepEqual(card.referencePaths, ['project/ref.png'])
  assert.equal(card.aspectRatio, '16:9')
  assert.equal(card.referenceCount, 1)
  assert.equal(card.promptPreview?.length, 120)
  assert.ok(card.promptPreview?.startsWith('清晨 山林'))
  s.references[0].expectedHash = digest('original')
  assert.equal(seedCard(s).coverPath, undefined)
})
test('a submitted video is polled, downloaded once, projected in place and indexed without reopening it', async (t) => {
  const { cwd, media, provider } = await setup(t, 1)
  let polls = 0,
    downloads = 0
  const phases: string[] = []
  provider.poll = async () => (++polls === 1 ? { state: 'running' } : { state: 'succeeded', url: 'mock-result' })
  provider.download = async (url) => {
    assert.equal(url, 'mock-result')
    downloads++
    return Buffer.from('downloaded')
  }
  const response = await media
    .bridge({ cwd, sessionId: 'a', turnId: 't' }, (job) => phases.push(job.phase))
    .call('media_generate_video', {
      requestId: 'auto',
      mode: 'text',
      durationSeconds: 6,
      prompt: '树影',
      outputPath: 'video/树林.mp4',
    })
  assert.equal(response.success, true)
  await media.settle()
  assert.equal(polls, 2)
  assert.equal(downloads, 1)
  assert.ok(phases.includes('正在下载视频'))
  const path = join(cwd, 'video/树林.mp4')
  assert.equal(await fs.readFile(path, 'utf8'), 'downloaded')
  const output: Entry = { name: '树林.mp4', id: 'video', path, size: 10, mtime: 1, kind: 'file', fileType: 'video' }
  const seed: Entry = {
    ...output,
    id: 'draft',
    name: '树林.seed.json',
    path: join(cwd, 'video/树林.seed.json'),
    fileType: 'text',
  }
  const files = projectSeeds(await media.cards(cwd, [seed, output]))
  assert.equal(files.length, 1)
  assert.equal(files[0].seedSlot?.path, seed.path)
  assert.equal((await media.archive.history(cwd, path)).records[0].seed.prompt, '树影')
})
test('manual and agent jobs update one card per job in the bound conversation, including after restart', async (t) => {
  const { AgentService } = await import('../src/main/agents/service.ts')
  const { parseMediaJob } = await import('../src/core/media.ts')
  const { media, cwd, state, provider } = await setup(t)
  const agent = new AgentService({
    directory: join(state, 'sessions'),
    currentRoot: () => cwd,
    media,
    emit: () => {},
    detect: async () => [],
  })
  await agent.initialize()
  const parent = await agent.create('codex', cwd)
  const other = await agent.create('codex', cwd)
  try {
    const seed = picture()
    const path = await saveSeed(cwd, cwd, seed)
    const a = await media.submitSeed(cwd, path, seed, parent.id)
    const b = await media.submitSeed(cwd, path, seed, other.id)
    assert.equal(a.jobId, b.jobId)
    assert.equal(a.seedPath, '湖畔.seed.json')
    await media.settle()
    const bridge = media.bridge({ cwd, sessionId: parent.id, turnId: 'turn' })
    assert.ok((await bridge.call('media_job_status', { jobId: a.jobId })).success)
    assert.ok(
      (await bridge.call('media_generate_image', { prompt: '山林', outputPath: '山林.png', requestId: 'image' }))
        .success
    )
    await media.settle()
    const cards = parent.messages.map((m) => parseMediaJob(m.text)).filter(Boolean)
    assert.equal(cards.length, 2)
    assert.ok(cards.every((c) => c?.state === 'succeeded'))
    assert.equal(other.messages.filter((m) => parseMediaJob(m.text)).length, 0)
    const restored = new MediaService(state, provider)
    await restored.initialize()
    assert.equal(restored.viewsForSession(parent.id, cwd).length, 2)
    assert.equal(restored.viewsForSession(other.id, cwd).length, 0)
    await restored.dispose()
  } finally {
    await agent.dispose()
  }
})
test('seed lock rejects changed references before generation', async (t) => {
  const { cwd, media, provider } = await setup(t)
  const s = picture()
  s.references[0].expectedHash = digest('before')
  const path = await saveSeed(cwd, cwd, s)
  let calls = 0
  provider.image = async () => {
    calls++
    throw Error()
  }
  await assert.rejects(media.submitSeed(cwd, path, s), /变化/)
  assert.equal(calls, 0)
})
test('agent creates a normal seed file and resumes a video by polling without resubmission', async (t) => {
  const { cwd, media, provider } = await setup(t)
  let calls = 0
  provider.video = async () => {
    calls++
    return 'provider-private'
  }
  provider.poll = async () => {
    throw Error('network')
  }
  const response = await media.bridge({ cwd, sessionId: 'a', turnId: 't' }).call('media_generate_video', {
    requestId: 'test',
    mode: 'text',
    durationSeconds: 6,
    prompt: '树影',
    outputPath: 'video/树林.mp4',
  })
  await media.settle()
  assert.equal(response.success, true)
  const seed = await readSeed(cwd, join(cwd, 'video/树林.seed.json'))
  assert.equal(seed.prompt, '树影')
  assert.ok(!encodeSeed(seed).includes('provider-private'))
  const id = JSON.parse(response.text).jobId
  provider.poll = async () => ({ state: 'succeeded', url: 'unused' })
  await Promise.all([media.resume(cwd, id), media.resume(cwd, id)])
  await media.settle()
  assert.equal(calls, 1)
  assert.equal((await media.archive.history(cwd, join(cwd, 'video/树林.mp4'))).records[0].seed.seedId, seed.seedId)
})
test('cloud manual associations keep every recipe by content within an account, including audio', () => {
  const db = openStore(':memory:')
  try {
    const a = new Storage(db, 'a'),
      b = new Storage(db, 'b')
    const s = picture(),
      root = CLOUD_ROOT
    const first = a.saveSeed(root, s)
    a.upload(root, 'ref.png', Buffer.from('original'))
    a.upload(root, s.outputName, Buffer.from('media'))
    b.upload(root, s.outputName, Buffer.from('media'))
    a.attachSeed(first, s)
    a.attachSeed(first, s)
    const second = { ...s, seedId: randomUUID(), outputName: 'variant.png', prompt: '变体' } as Seed
    const next = a.saveSeed(root, second)
    a.upload(root, second.outputName, Buffer.from('media'))
    a.attachSeed(next, second)
    assert.equal(a.mediaHistory(root + '/湖畔.png').records.length, 2)
    const id = a.mediaHistory(root + '/湖畔.png').records[0].id
    assert.equal(b.mediaHistory(root + '/湖畔.png').records.length, 0)
    assert.throws(() => b.snapshot(id, 0))
    a.trash(root + '/ref.png')
    assert.equal(Buffer.from(a.snapshot(id, 0).bytes).toString(), 'original')
    a.rename(root + '/湖畔.png', 'changed.png')
    assert.equal(a.mediaHistory(root + '/changed.png').records.length, 2)
    assert.equal(projectSeeds(a.list(root)).length, 2)
    const sound: Seed = {
      ...s,
      seedId: randomUUID(),
      kind: 'audio',
      model: 'unconfigured',
      parameters: { durationSeconds: 7 },
      references: [],
      outputName: 'a.wav',
    }
    const audio = a.saveSeed(root, sound)
    a.upload(root, 'a.wav', Buffer.from('audio'))
    a.attachSeed(audio, sound)
    assert.equal(a.mediaHistory(root + '/a.wav').records[0].manual, true)
  } finally {
    db.close()
  }
})

test('local table sources follow same-folder renames without assigning the output to a copy', async (t) => {
  const { cwd, media } = await setup(t)
  const seed = picture()
  seed.tableSource = { table: '灵感.csv', shot: '03' }
  const path = await saveSeed(cwd, cwd, seed)
  await fs.writeFile(join(cwd, seed.outputName), 'output')
  await media.archive.attach(cwd, path, seed)
  const entry = async (name: string, fileType: Entry['fileType']): Promise<Entry> => {
    const path = join(cwd, name)
    const s = await fs.stat(path)
    return { path, name, id: s.dev + '-' + s.ino, kind: 'file', mtime: s.mtimeMs, size: s.size, fileType }
  }
  await fs.rename(join(cwd, seed.outputName), join(cwd, '变更.png'))
  const out = await entry('变更.png', 'image')
  await fs.rename(path, join(cwd, '改名.seed.json'))
  const draft = await entry('改名.seed.json', 'text')
  const projected = projectSeeds(await media.cards(cwd, [draft, out]))
  assert.equal(projected.length, 1)
  assert.deepEqual(projected[0].seedSlot?.tableSource, seed.tableSource)
  await fs.copyFile(draft.path, join(cwd, '重复.seed.json'))
  const duplicate = await entry('重复.seed.json', 'text')
  assert.equal(projectSeeds(await media.cards(cwd, [draft, out, duplicate])).length, 3)
  await fs.writeFile(out.path, 'unrelated file')
  assert.equal(projectSeeds(await media.cards(cwd, [draft, await entry('变更.png', 'image')])).length, 2)
})

test('one failed dispatch consumes the physical file and seed ID, a new version gets its own attempt', async (t) => {
  const { media, provider, cwd, state } = await setup(t)
  let calls = 0
  provider.image = async () => {
    calls++
    throw new Error('provider declined')
  }
  const seed = picture(),
    path = await saveSeed(cwd, cwd, seed)
  const job = await media.submitSeed(cwd, path, seed)
  await media.settle()
  const again = await media.submitSeed(cwd, path, seed)
  assert.equal(again.jobId, job.jobId)
  assert.equal(again.state, 'failed')
  await media.dispose()

  const other = new MediaService(state, provider)
  await other.initialize()
  const moved = join(cwd, '改名.seed.json')
  await fs.rename(path, moved)
  const changed = { ...seed, seedId: randomUUID(), outputName: '新名字.png' }
  await fs.writeFile(moved, encodeSeed(changed))
  await assert.rejects(other.submitSeed(cwd, moved, changed), /已经生成过/)
  await assert.rejects(other.updateSeed(cwd, moved, changed, { ...changed, prompt: '改写' }), /已经生成过/)
  const entry: Entry = {
    id: 'file',
    path: moved,
    name: '改名.seed.json',
    kind: 'file',
    fileType: 'text',
    size: 20,
    mtime: 1,
  }
  assert.equal((await other.cards(cwd, [entry]))[0].seed?.state, 'used')
  await fs.writeFile(join(cwd, changed.outputName), 'manual')
  await assert.rejects(other.archive.attach(cwd, moved, changed), /已经生成过/)
  const copy = { ...seed, seedId: seed.seedId.toUpperCase(), outputName: '副本.png' }
  await assert.rejects(other.submitSeed(cwd, await saveSeed(cwd, cwd, copy), copy), /已经生成过/)
  assert.equal(calls, 1)
  const version = { ...seed, seedId: randomUUID(), outputName: '湖畔-v2.png' }
  const task = await other.submitSeed(cwd, await saveSeed(cwd, cwd, version), version)
  await other.settle()
  assert.notEqual(task.jobId, job.jobId)
  assert.equal(calls, 2)
  await other.dispose()
})

test('two clients sharing one profile cannot both dispatch a seed', async (t) => {
  const { media, provider, cwd, state } = await setup(t)
  const second = new MediaService(state, provider)
  await second.initialize()
  const seed = picture(),
    path = await saveSeed(cwd, cwd, seed)
  let calls = 0
  provider.image = async () => {
    calls++
    throw Error('failed')
  }
  const results = await Promise.allSettled([media.submitSeed(cwd, path, seed), second.submitSeed(cwd, path, seed)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  await Promise.all([media.settle(), second.settle()])
  assert.equal(calls, 1)
  await Promise.all([media.dispose(), second.dispose()])
  const third = new MediaService(state, provider)
  await third.initialize()
  assert.equal((await third.submitSeed(cwd, path, seed)).state, 'failed')
  assert.equal(calls, 1)
  await third.dispose()
})

test('validation failure leaves the file editable, a submitted agent seed cannot be recycled manually', async (t) => {
  const { media, provider, cwd } = await setup(t)
  let calls = 0
  provider.image = async () => {
    calls++
    throw Error('rejected')
  }
  const seed = picture(),
    path = await saveSeed(cwd, cwd, seed)
  await fs.unlink(join(cwd, 'ref.png'))
  await assert.rejects(media.submitSeed(cwd, path, seed))
  const fixed = { ...seed, references: [] }
  await media.updateSeed(cwd, path, seed, fixed)
  assert.equal(calls, 0)
  await media.submitSeed(cwd, path, fixed)
  await media.settle()
  assert.equal(calls, 1)
  const response = await media
    .bridge({ cwd, sessionId: 'a', turnId: 't' })
    .call('media_generate_image', { requestId: 'new', prompt: 'A', outputPath: 'agent.png' })
  assert.ok(response.success)
  await media.settle()
  const agentPath = join(cwd, 'agent.seed.json')
  const agentSeed = await readSeed(cwd, agentPath)
  await assert.rejects(media.archive.checkDraft(cwd, agentPath, agentSeed), /已经生成过/)
  const replay = await media.submitSeed(cwd, agentPath, agentSeed)
  assert.equal(replay.jobId, JSON.parse(response.text).jobId)
  assert.equal(replay.state, 'failed')
  assert.equal(calls, 2)
})

test('cloud association consumes a UUID even if copied with different case', () => {
  const db = openStore(':memory:')
  try {
    const a = new Storage(db, 'a'),
      seed = picture()
    a.upload(CLOUD_ROOT, 'ref.png', Buffer.from('ref'))
    a.upload(CLOUD_ROOT, seed.outputName, Buffer.from('output'))
    a.attachSeed(a.saveSeed(CLOUD_ROOT, seed), seed)
    const copy = { ...seed, seedId: seed.seedId.toUpperCase(), outputName: 'copy.png' }
    const path = a.saveSeed(CLOUD_ROOT, copy)
    a.upload(CLOUD_ROOT, copy.outputName, Buffer.from('copy'))
    assert.throws(() => a.attachSeed(path, copy), /已经生成过/)
    assert.equal(a.list(CLOUD_ROOT).find((e) => e.path === path)?.seed?.state, 'used')
  } finally {
    db.close()
  }
})

test('a missing job log never grants another attempt to a dispatched seed', async (t) => {
  const { media, provider, cwd, state } = await setup(t)
  const seed = picture(),
    path = await saveSeed(cwd, cwd, seed)
  let calls = 0
  provider.image = async () => {
    calls++
    throw Error('no response')
  }
  await media.submitSeed(cwd, path, seed)
  await media.settle()
  await media.dispose()
  await fs.rename(join(state, 'jobs.json'), join(state, 'unavailable.json'))
  const other = new MediaService(state, provider)
  await other.initialize()
  await assert.rejects(other.submitSeed(cwd, path, seed), /已经生成过/)
  assert.equal(calls, 1)
  await other.dispose()
})

test('grouping a paired result moves its single-use file and preserves provenance across undo', async (t) => {
  const { cwd, media } = await setup(t)
  const { listDir, moveEntry, makeDir, removeEmptyDir } = await import('../src/main/localSource.ts')
  const { groupEntries, undoGroup } = await import('../src/core/fileGroup.ts')
  const host = {
    list: async (dir: string) => media.cards(cwd, await listDir(dir)),
    mkdir: makeDir,
    move: moveEntry,
    rmdirEmpty: removeEmptyDir,
  }
  const s = picture(),
    path = await saveSeed(cwd, cwd, s)
  await fs.writeFile(join(cwd, s.outputName), 'output')
  await media.archive.attach(cwd, path, s)
  await fs.writeFile(join(cwd, '笔记.txt'), '内容')
  const files = projectSeeds(await host.list(cwd)).filter((e) => e.name !== 'ref.png')
  assert.equal(files.length, 2)
  const group = await groupEntries(host, files, '灵感')
  assert.equal(group.members.length, 3)
  const output = join(group.folder.path, s.outputName)
  const paired = projectSeeds(await host.list(group.folder.path)).find((e) => e.path === output)!
  assert.ok(paired.seedSlot)
  assert.equal(paired.seedSlot.id, files.find((e) => e.seedSlot)!.seedSlot!.id)
  assert.equal((await readSeed(cwd, paired.seedSlot.path)).prompt, s.prompt)
  await assert.rejects(media.updateSeed(cwd, paired.seedSlot.path, s, s), /已经生成过/)
  assert.equal(await undoGroup(host, group), true)
  assert.ok(projectSeeds(await host.list(cwd)).some((e) => e.seedSlot?.path === path))
})

test('cloud subproject keeps account-relative references and linked IDs after grouping', async (t) => {
  const { groupEntries, undoGroup } = await import('../src/core/fileGroup.ts')
  const db = openStore(':memory:')
  t.after(() => db.close())
  const store = new Storage(db, 'a')
  const host = {
    list: async (path: string) => store.list(path),
    mkdir: async (path: string, name: string) => store.mkdir(path, name),
    move: async (path: string, dir: string, name: string) => store.move(path, dir, name),
    rmdirEmpty: async (path: string) => store.rmdirEmpty(path),
  }
  const dir = store.mkdir(CLOUD_ROOT, '创作')
  if (!dir.ok) throw Error(dir.error)
  const s = picture()
  s.references[0].path = '创作/ref.png'
  store.upload(dir.path, 'ref.png', Buffer.from('source'))
  const path = store.saveSeed(dir.path, s)
  store.upload(dir.path, s.outputName, Buffer.from('result'))
  store.attachSeed(path, s)
  const group = await groupEntries(host, projectSeeds(store.list(dir.path)), '灵感')
  const files = projectSeeds(store.list(group.folder.path))
  assert.equal(files.length, 2)
  const output = files.find((f) => f.seedSlot)!
  assert.equal(output.seedSlot?.path, group.folder.path + '/' + path.split('/').at(-1))
  assert.deepEqual(output.generationRefs, [{ path: '创作/ref.png', kind: 'image', hash: digest('source') }])
  const record = store.mediaHistory(output.path).records[0]
  assert.equal(record.seed.prompt, s.prompt)
  assert.equal(Buffer.from(store.snapshot(record.id, 0).bytes).toString(), 'source')
  assert.equal(await undoGroup(host, group), true)
  assert.equal(projectSeeds(store.list(dir.path)).length, 2)
})

test('project copy preserves provenance, snapshots and single-use seeds across independent profiles',async t=>{
  const {cwd,state,media,provider}=await setup(t)
  await media.openProject(cwd)
  const seed=picture()
  const path=await saveSeed(cwd,cwd,seed)
  const first=await media.submitSeed(cwd,path,seed)
  for(let i=0;i<200 && media.projectJobs(cwd)[0]?.state!=='succeeded';i++) await new Promise(r=>setTimeout(r,10))
  const job=media.projectJobs(cwd)[0]
  assert.equal(job.state,'succeeded')
  await media.dispose()
  const copy=cwd+' copy'
  await fs.cp(cwd,copy,{recursive:true})
  await fs.unlink(join(copy,'ref.png'))
  const restored=new MediaService(state+'-fresh',provider)
  await restored.initialize()
  await restored.openProject(copy)
  const result=join(copy,job.name)
  const history=await restored.archive.history(copy,result)
  assert.equal(history.records[0].seed.prompt,seed.prompt)
  assert.equal(Buffer.from(await restored.archive.snapshot(copy,first.jobId,0)).toString(),'source-v1')
  assert.equal(restored.projectJobs(copy)[0].outputPath,result)
  assert.equal(restored.projectJobs(copy)[0].resume,false)
  await assert.rejects(restored.submitSeed(copy,join(copy,seed.outputName.replace('.png','.seed.json')),seed),/已经生成过/)
  await restored.dispose()
})
