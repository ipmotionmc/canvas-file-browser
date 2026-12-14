import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOUD_ROOT as root } from '../src/core/cloud.ts'
import { seedFormat, type Seed } from '../src/core/seed.ts'
import { WorkspaceMedia } from '../services/workspace/media.ts'
import { openStore, Storage } from '../services/workspace/storage.ts'
import { workspaceService } from '../services/workspace/server.ts'
import type { GenerationProvider } from '../src/main/media/provider.ts'

function picture(): Seed {
  return {
    format: seedFormat,
    version: 1,
    seedId: randomUUID(),
    kind: 'image',
    model: 'nano-banana-2',
    outputName: 'still.png',
    prompt: 'lake',
    references: [],
    parameters: { aspectRatio: '16:9', imageSize: '1K' },
  }
}
function movie(): Seed {
  return {
    format: seedFormat,
    version: 1,
    seedId: randomUUID(),
    kind: 'video',
    model: 'seedance-2.0',
    outputName: 'movie.mp4',
    prompt: 'waves',
    references: [],
    parameters: {
      aspectRatio: '16:9',
      durationSeconds: 5,
      resolution: '720p',
      generateAudio: false,
      mode: 'text',
    },
  }
}
const fake = (): GenerationProvider => ({
  capabilities: () => ({ image: true, video: true, references: true }),
  image: async () => ({ data: Buffer.from('image'), mime: 'image/jpeg' }),
  video: async () => 'private-remote-id',
  poll: async () => ({ state: 'succeeded', url: 'private-signed-url' }),
  download: async () => Buffer.from('video'),
})
async function fixture(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), 'cloud-media-'))
  const db = openStore(join(tmp, 'workspace.sqlite'))
  const a = new Storage(db, 'alice'),
    b = new Storage(db, 'bob')
  const options = { directory: join(tmp, 'jobs'), provider: fake(), pollMs: 2 }
  t.after(async () => {
    db.close()
    await rm(tmp, { recursive: true, force: true })
  })
  return { db, a, b, options, worker: new WorkspaceMedia(db, options) }
}

test('cloud submission locks each seed, freezes refs and follows the output directory without overwriting', async (t) => {
  const { a, b, options, worker } = await fixture(t)
  const seed = picture()
  seed.references = [{ kind: 'image', path: 'ref.png' }]
  const original = Buffer.from('original')
  a.upload(root, 'ref.png', original)
  const path = a.saveSeed(root, seed)
  let calls = 0,
    finish!: () => void
  const wait = new Promise<void>((ok) => {
    finish = ok
  })
  options.provider.image = async () => {
    calls++
    await wait
    return { data: Buffer.from('new'), mime: 'image/jpeg' }
  }
  await Promise.all([worker.submit(a, path, seed), worker.submit(a, path, seed)])
  assert.equal(calls, 1)
  assert.throws(() => a.updateSeed(path, seed, seed))
  assert.throws(() => a.trash(path))
  a.trash(root + '/ref.png')
  a.upload(root, 'ref.png', Buffer.from('changed'))
  a.mkdir(root, 'results')
  a.move(path, root + '/results')
  a.upload(root + '/results', 'still.jpg', Buffer.from('other'))
  finish()
  await worker.settle()
  const items = a.list(root + '/results')
  const card = items.find((item) => item.seed)?.seed!
  assert.equal(card.state, 'succeeded')
  assert.equal(card.result, 'still 2.jpg')
  const history = a.mediaHistory(root + '/results/' + card.result)
  assert.equal(history.records.length, 1)
  assert.equal(history.records[0].manual, false)
  assert.equal(Buffer.from(a.snapshot(history.records[0].id, 0).bytes).toString(), 'original')
  assert.throws(() => b.snapshot(history.records[0].id, 0))
  assert.deepEqual(await readdir(options.directory), [])
  const duplicate = a.saveSeed(root, seed)
  await assert.rejects(worker.submit(a, duplicate, seed))
  assert.equal(calls, 1)
})

test('interrupted video resumes only for its owner after restart, without another submission', async (t) => {
  const { a, b, db, worker, options } = await fixture(t)
  let posts = 0
  options.provider.video = async () => {
    posts++
    return 'private-remote-id'
  }
  options.provider.poll = async () => {
    throw Error('private-remote-id')
  }
  const seed = movie()
  const path = a.saveSeed(root, seed)
  await worker.submit(a, path, seed)
  await worker.settle()
  const card = a.list(root)[0].seed!
  assert.equal(card.state, 'interrupted')
  assert.equal(card.resume, true)
  assert.doesNotMatch(JSON.stringify(card), /private-remote-id/)
  const restarted = new WorkspaceMedia(db, options)
  assert.throws(() => restarted.resume(b, card.jobId))
  options.provider.poll = fake().poll
  restarted.resume(a, card.jobId)
  await restarted.settle()
  assert.equal(a.list(root).find((e) => e.seed)?.seed?.state, 'succeeded')
  assert.equal(posts, 1)
  assert.deepEqual(await readdir(options.directory), [])
})

test('unavailable local inputs and invalid references leave editable drafts and no charge', async (t) => {
  const { a, b, worker, options } = await fixture(t)
  let calls = 0
  options.provider.video = async () => {
    calls++
    return 'unreachable'
  }
  const seed = movie()
  if (seed.kind !== 'video') throw Error()
  seed.parameters.mode = 'reference'
  seed.references = [{ kind: 'image', path: 'ref.gif' }]
  const path = a.saveSeed(root, seed)
  b.upload(root, 'ref.gif', Buffer.from('other account'))
  await assert.rejects(worker.submit(a, path, seed))
  a.upload(root, 'ref.gif', Buffer.from('test'))
  await assert.rejects(worker.submit(a, path, seed), /参考素材格式/)
  await worker.settle()
  assert.equal(a.list(root).find((e) => e.seed)?.seed?.state, 'draft')
  a.updateSeed(path, seed, { ...seed, prompt: 'edited' })
  assert.equal(calls, 0)
})

test('a draft stays idle until one-click submit and the browser receives no remote handles', async (t) => {
  const { options } = await fixture(t)
  const server = workspaceService({
    local: true,
    accounts: {},
    file: ':memory:',
    publicDir: tmpdir(),
    media: options,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const call = async (op: string, ...args: unknown[]) => {
    const res = await fetch('http://127.0.0.1:' + addr.port + '/api/' + op, {
      method: 'POST',
      headers: { 'X-Workspace': '1' },
      body: JSON.stringify(args),
    })
    const data = await res.json()
    if (!res.ok) throw Error(data.error)
    assert.doesNotMatch(JSON.stringify(data), /private-signed-url|private-remote-id/)
    return data
  }
  assert.deepEqual(await call('mediaCapabilities'), { image: true, video: true, references: true })
  const seed = movie()
  const path = await call('saveSeed', root, seed)
  assert.equal((await call('list', root))[0].seed.state, 'draft')
  await assert.rejects(call('submitSeed', path, seed, false), /参数/)
  assert.equal(await call('submitSeed', path, seed), true)
  for (let i = 0; i < 100; i++) {
    if ((await call('list', root)).some((e: any) => e.seed?.result === 'movie.mp4')) break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal((await call('mediaHistory', root + '/movie.mp4')).records[0].seed.seedId, seed.seedId)
})

test('recovery republishes a completed result after a write failure without calling the provider twice', async (t) => {
  const { a, db, worker, options } = await fixture(t)
  let calls = 0
  options.provider.image = async () => {
    calls++
    return { data: Buffer.from('recovered'), mime: 'image/jpeg' }
  }
  const seed = picture(),
    path = a.saveSeed(root, seed)
  db.exec("CREATE TRIGGER fail_result BEFORE INSERT ON seed_records BEGIN SELECT RAISE(ABORT,'full');END")
  await worker.submit(a, path, seed)
  await worker.settle()
  const pending = a.list(root)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].seed?.resume, true)
  db.exec('DROP TRIGGER fail_result')
  // Simulate an exit after the owner requested recovery, before the worker ran.
  a.resumeGeneration(pending[0].seed!.jobId!)
  const restarted = new WorkspaceMedia(db, options)
  restarted.recover()
  await restarted.settle()
  assert.equal(a.list(root).find((e) => e.seed)?.seed?.state, 'succeeded')
  assert.equal(Buffer.from(a.content(root + '/still.jpg')).toString(), 'recovered')
  assert.equal(calls, 1)
})

test('project tasks isolate tenants, respect folder boundaries and follow moved results', async (t) => {
  const { a, b, worker } = await fixture(t)
  a.mkdir(root, 'film')
  a.mkdir(root, 'film-2')
  const dir = root + '/film',
    seed = picture()
  const path = a.saveSeed(dir, seed)
  assert.deepEqual(a.projectJobs(root), [])
  await worker.submit(a, path, seed)
  await worker.settle()
  assert.deepEqual(b.projectJobs(root), [])
  assert.deepEqual(a.projectJobs(root + '/film-2'), [])
  const job = a.projectJobs(dir)[0]
  assert.equal(job.seedPath, path)
  assert.equal(job.outputPath, dir + '/still.jpg')
  assert.equal(job.state, 'succeeded')
  a.rename(job.outputPath!, 'changed.jpg')
  a.upload(dir, 'still.jpg', Buffer.from('replacement'))
  assert.equal(a.projectJobs(root)[0].outputPath, dir + '/changed.jpg')
  a.move(path, root + '/film-2')
  assert.equal(a.projectJobs(dir)[0].seedPath, undefined)
  assert.equal(a.projectJobs(root + '/film-2')[0].outputPath, undefined)
  assert.equal(a.projectJobs(root).length, 1)
  assert.throws(() => a.projectJobs('/'))
})

test('workspace downloads retry under one reservation and publish exactly once', async t => {
  const { TransientReadError } = await import('../src/main/media/providers/transport.ts')
  const { a, worker, options } = await fixture(t)
  let posts = 0, polls = 0, downloads = 0
  options.provider.video = async () => 'remote-' + ++posts
  options.provider.poll = async id => {
    assert.equal(id, 'remote-1')
    return { state: 'succeeded', url: 'private-link-' + ++polls }
  }
  options.provider.download = async url => {
    if (++downloads === 1) throw new TransientReadError('link expired')
    assert.equal(url, 'private-link-2')
    return Buffer.from('complete')
  }
  const seed = movie()
  const path = a.saveSeed(root, seed)
  await worker.submit(a, path, seed)
  await worker.settle()
  assert.deepEqual([posts, polls, downloads], [1, 2, 2])
  const entries = a.list(root)
  assert.equal(entries.filter(e => e.name === seed.outputName).length, 1)
  assert.equal(entries.find(e => e.seed)?.seed?.state, 'succeeded')
  assert.doesNotMatch(JSON.stringify(entries), /private-link|remote-1/)
})

test('external media references are verified and generated objects keep seed history and archived inputs', async t => {
  const {db,options} = await fixture(t)
  const {Readable} = await import('node:stream')
  const data = new Map<string,Buffer>()
  const objects: import('../services/workspace/objects.ts').MediaObjects = {
    async put(key,bytes) { data.set(key,Buffer.from(bytes)) },
    async read(key,start,end) { return Readable.from(data.get(key)!.subarray(start,end+1)) },
  }
  const store = new Storage(db,'external',objects)
  const worker = new WorkspaceMedia(db, options, objects)
  const seed = picture()
  seed.references = [{ kind:'image',path:'ref.png' }]
  await store.ingest(root,'ref.png',Buffer.from('reference'))
  const path = store.saveSeed(root,seed)
  const key = [...data.keys()][0]
  data.set(key,Buffer.from('corrupted'))
  await assert.rejects(worker.submit(store,path,seed),/校验失败/)
  assert.equal(store.projectJobs(root).length,0)
  data.set(key,Buffer.from('reference'))
  await worker.submit(store,path,seed)
  await worker.settle()
  assert.equal(data.size,2)
  const output = store.list(root).find(e=>e.generationRefs)!
  assert.ok(output)
  const record = store.mediaHistory(output.path).records[0]
  assert.equal(record.seed.prompt,seed.prompt)
  assert.equal(Buffer.from(store.snapshot(record.id,0).bytes).toString(),'reference')
  assert.equal(db.prepare('SELECT content FROM entries WHERE id=?').get(output.id)?.content,null)
})
