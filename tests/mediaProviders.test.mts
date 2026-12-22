import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadMediaConfig } from '../src/main/media/credentials.ts'
import { CloudMediaProvider } from '../src/main/media/provider.ts'
import { MediaService } from '../src/main/media/service.ts'
import { createMediaService } from '../src/main/media/bootstrap.ts'

async function setup(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'media-provider-')))
  const cwd = join(root, 'project')
  await fs.mkdir(cwd)
  const saved = process.env
  process.env = Object.fromEntries(Object.entries(saved).filter(([key]) => !key.startsWith('CANVAS_MEDIA_')))
  t.after(async () => {
    process.env = saved
    await fs.rm(root, { recursive: true, force: true })
  })
  return { root, cwd }
}
const image = { requestId: 'still', prompt: 'a lagoon', outputPath: 'still.png' }
const video = {
  requestId: 'motion',
  prompt: 'a lagoon',
  mode: 'text' as const,
  outputPath: 'motion.mp4',
  durationSeconds: 5,
}

test('host reads only user data .env, supports legacy and explicit files, and keeps keys private', async (t) => {
  const { root, cwd } = await setup(t)
  const fallback = join(root, 'legacy.env')
  await fs.writeFile(fallback, 'GenPpioApiKey=legacy')
  await fs.writeFile(join(root, 'media-host.json'), JSON.stringify({ credentialsFile: fallback }))
  await fs.writeFile(join(cwd, '.env'), 'CANVAS_MEDIA_PPIO_KEY=untrusted')
  assert.equal((await loadMediaConfig(root)).credentials.ppio, 'legacy')
  await fs.writeFile(
    join(root, '.env'),
    [
      'CANVAS_MEDIA_IMAGE_PROVIDER=novita',
      'CANVAS_MEDIA_VIDEO_PROVIDER=ppio',
      'GEN_NOVITA_API_KEY="novita#test" # comment',
      'CANVAS_MEDIA_R2_ACCOUNT_ID=partial',
    ].join('\n')
  )
  const { credentials, protectedPaths } = await loadMediaConfig(root)
  assert.equal(credentials.novita, 'novita#test')
  assert.equal(credentials.ppio, undefined)
  assert.equal(credentials.storage, undefined)
  assert.deepEqual(protectedPaths, [join(root, '.env')])
  assert.equal(process.env.CANVAS_MEDIA_NOVITA_KEY, undefined)
  const service = await createMediaService(root)
  try {
    const result = await service.bridge({ cwd, sessionId: 's', turnId: 't' }).call('media_capabilities', {})
    assert.equal(result.success, true)
    assert.doesNotMatch(result.text, /novita#test|legacy/)
    const caps = JSON.parse(result.text)
    assert.equal(caps.image, true)
    assert.equal(caps.video, false)
    assert.deepEqual(caps.models.map((m: { id: string }) => m.id), ['nano-banana-2', 'seedance-2.5', 'seedance-2.0', 'seedance-2.0-fast', 'seedance-2.0-mini'])
  } finally {
    await service.dispose()
  }
  process.env.CANVAS_MEDIA_CREDENTIALS_FILE = fallback
  process.env.CANVAS_MEDIA_PPIO_KEY = 'override'
  assert.equal((await loadMediaConfig(root)).credentials.ppio, 'override')
  process.env.CANVAS_MEDIA_IMAGE_PROVIDER = 'unknown-private-value'
  await assert.rejects(
    loadMediaConfig(root),
    (err) => String(err).includes('IMAGE_PROVIDER') && !String(err).includes('unknown-private-value')
  )
})

test('selected gateways pair credentials, models and reference registration', async () => {
  let cleanup = false
  const calls: string[] = []
  const provider = new CloudMediaProvider(
    { imageProvider: 'novita', videoProvider: 'ppio', novita: 'img', ppio: 'vid' },
    async (url, init) => {
      const { hostname, pathname, searchParams } = new URL(String(url))
      const body = JSON.parse(String(init?.body))
      calls.push(hostname)
      assert.equal(init?.redirect, 'error')
      const auth = new Headers(init?.headers).get('authorization')
      if (hostname === 'api.novita.ai') {
        assert.equal(auth, 'Bearer img')
        assert.match(pathname, /gemini-3\.1-flash-image:generateContent$/)
        return Response.json({
          candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'eA==' } }] } }],
        })
      }
      assert.equal(hostname, 'api.ppio.com')
      assert.equal(auth, 'Bearer vid')
      if (searchParams.has('Action')) {
        assert.equal(pathname, '/v3/synthetic-cn/bytedance/ark')
        return Response.json({ Result: { Id: 'ref', Status: 'Active' } })
      }
      assert.equal(cleanup, true)
      assert.equal(pathname, '/v3/bytedance-cn/metered/contents/generations/tasks')
      assert.equal(body.model, 'doubao-seedance-2-0-260128')
      assert.equal(body.content[1].image_url.url, 'asset://ref')
      return Response.json({ id: 'remote' })
    },
    {
      stage: async () => ({
        url: 'https://example.org/ref',
        cleanup: async () => {
          cleanup = true
        },
      }),
    }
  )
  assert.equal((await provider.image(image, [])).mime, 'image/jpeg')
  await provider.video(
    { ...video, mode: 'reference' },
    [{ kind: 'image', mime: 'image/jpeg', path: 'a.jpg', relativePath: 'a.jpg', bytes: 1 }],
    () => {}
  )
  assert.deepEqual(calls, ['api.novita.ai', ...Array(3).fill('api.ppio.com')])
})

test('restart after switching channels polls the original gateway exactly once without another POST', async (t) => {
  const { root, cwd } = await setup(t)
  const dir = join(root, 'jobs')
  const scope = { cwd, sessionId: 's', turnId: 't' }
  let posts = 0
  const original = new MediaService(
    dir,
    new CloudMediaProvider({ videoProvider: 'ppio', ppio: 'original' }, async (_url, init) => {
      if (init?.method === 'POST') {
        posts++
        return Response.json({ id: 'remote' })
      }
      throw Error('offline')
    }),
    { pollMs: 1 }
  )
  await original.initialize()
  const bridge = original.bridge(scope)
  const submitted = await bridge.call('media_generate_video', video)
  assert.ok(submitted.success)
  await original.settle()
  const job = original.viewsForSession('s', cwd)[0]
  assert.equal(job.state, 'interrupted')
  await original.dispose()
  const seen: string[] = []
  const resumed = new MediaService(
    dir,
    new CloudMediaProvider(
      { videoProvider: 'novita', novita: 'new', ppio: 'original' },
      async (url, init) => {
        seen.push(String(url))
        if (init?.method === 'POST') posts++
        if (String(url).startsWith('https://cdn.example/')) {
          assert.equal(init?.headers, undefined)
          return new Response('0000ftyp0000')
        }
        assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer original')
        return Response.json({ status: 'succeeded', content: { video_url: 'https://cdn.example/out.mp4' } })
      }
    )
  )
  await resumed.initialize()
  try {
    resumed.resumePendingVideos()
    await resumed.resume(cwd, job.jobId)
    await resumed.settle()
    assert.equal(resumed.viewsForSession('s', cwd)[0].state, 'succeeded')
    assert.equal(posts, 1)
    assert.deepEqual(seen, [
      'https://api.ppio.com/v3/bytedance-cn/metered/contents/generations/tasks/remote',
      'https://cdn.example/out.mp4',
    ])
  } finally {
    await resumed.dispose()
  }
})

test('uncertain paid requests never retry or expose upstream errors', async () => {
  let attempts = 0
  const provider = new CloudMediaProvider(
    { imageProvider: 'novita', novita: 'private', ppio: 'unused' },
    async () => {
      attempts++
      return new Response('private', { status: 502 })
    }
  )
  await assert.rejects(provider.image(image, []), (err) => err.uncertain && !String(err).includes('private'))
  assert.equal(attempts, 1)
})

const ready = (name: string) => Response.json({
  status: 'succeeded',
  content: { video_url: 'https://cdn.example/' + name + '?signature=private' },
})

test('read retries recover from offline, throttling and an expired download without resubmitting', async (t) => {
  const { root, cwd } = await setup(t)
  let posts = 0, polls = 0
  const links: string[] = [], phases: string[] = []
  const provider = new CloudMediaProvider({ novita: 'test-only' }, async (url, init) => {
    if (init?.method === 'POST') {
      posts++
      return Response.json({ id: 'private-task' })
    }
    if (String(url).startsWith('https://cdn.example/')) {
      links.push(new URL(String(url)).pathname)
      assert.equal(init?.headers, undefined)
      if (links.length === 1) return new Response(null, { status: 403 })
      return new Response('0000ftyp0000')
    }
    assert.match(String(url), /\/private-task$/)
    polls++
    if (polls === 1) throw Error('offline')
    if (polls === 2) return new Response(null, { status: 429 })
    if (polls === 3) return Response.json({ status: 'running' })
    return ready('v' + polls)
  })
  const service = new MediaService(join(root, 'jobs'), provider, { pollMs: 1 })
  await service.initialize()
  service.onSessionJob = (_, __, job) => phases.push(job.phase)
  try {
    const bridge = service.bridge({ cwd, sessionId: 's', turnId: 't' })
    assert.ok((await bridge.call('media_generate_video', video)).success)
    await service.settle()
    assert.equal(posts, 1)
    assert.equal(polls, 5)
    assert.deepEqual(links, ['/v4', '/v5'])
    assert.deepEqual(phases.filter(s => s.includes('重试')), [
      '查询暂时中断，等待重试（1/5）', '查询暂时中断，等待重试（2/5）', '下载暂时中断，等待重试（1/5）',
    ])
    const [job] = service.projectJobs(cwd)
    assert.equal(job.state, 'succeeded')
    assert.equal(await fs.readFile(job.outputPath!, 'utf8'), '0000ftyp0000')
    assert.equal((await service.archive.history(cwd, job.outputPath!)).records.length, 1)
    assert.doesNotMatch(JSON.stringify(job), /private-task|signature=/)
    assert.doesNotMatch(await fs.readFile(join(root, 'jobs/jobs.json'), 'utf8'), /cdn\.example|signature=/)
  } finally {
    await service.dispose()
  }
})

test('desktop startup resumes a download aborted on exit without opening the project or an agent', async t => {
  const { root, cwd } = await setup(t)
  await fs.writeFile(join(root, '.env'), 'CANVAS_MEDIA_NOVITA_KEY=test-only')
  const originalFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  let posts = 0, gets = 0, downloads = 0
  let started!: () => void
  const downloading = new Promise<void>(resolve => { started = resolve })
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') {
      posts++
      return Response.json({ id: 'saved-id' })
    }
    if (String(url).startsWith('https://cdn.example/')) {
      downloads++
      if (downloads === 1) {
        started()
        return new Promise<Response>((_, reject) => {
          init!.signal!.addEventListener('abort', () => reject(Error('quit')), { once: true })
        })
      }
      return new Response('0000ftyp0000')
    }
    assert.match(String(url), /\/saved-id$/)
    return ready(String(++gets))
  }
  const first = await createMediaService(root)
  const bridge = first.bridge({ cwd, sessionId: 's', turnId: 't' })
  assert.ok((await bridge.call('media_generate_video', video)).success)
  await downloading
  await first.dispose()
  await first.settle()
  await assert.rejects(fs.stat(join(cwd, video.outputPath)), { code: 'ENOENT' })
  const captured: import('../src/core/replay/generation.ts').GenerationFact[] = []
  const second = await createMediaService(root, (_path, _session, fact) => captured.push(fact))
  await second.settle()
  assert.equal(second.viewsForSession('s', cwd)[0].state, 'succeeded')
  assert.equal(captured[0].state, 'submitted')
  assert.equal(captured.at(-1)?.state, 'succeeded')
  assert.equal(captured.at(-1)?.recipe?.prompt, video.prompt)
  assert.doesNotMatch(JSON.stringify(captured), /saved-id|cdn.example|test-only/)
  await second.dispose()
  const third = await createMediaService(root)
  await third.settle()
  await third.dispose()
  assert.deepEqual([posts, gets, downloads], [1, 2, 2])
  assert.equal(await fs.readFile(join(cwd, video.outputPath), 'utf8'), '0000ftyp0000')
})

test('download retry budget survives fresh polls and preserves a resumable job after exhaustion', async t => {
  const { root, cwd } = await setup(t)
  let posts = 0, polls = 0, downloads = 0
  const provider = new CloudMediaProvider({ novita: 'test-only' }, async (url, init) => {
    if (init?.method === 'POST') {
      posts++
      return Response.json({ id: 'remote' })
    }
    if (String(url).startsWith('https://cdn.example/')) {
      downloads++
      return new Response(null, { status: 503 })
    }
    return ready(String(++polls))
  })
  const service = new MediaService(join(root, 'jobs'), provider, { pollMs: 1 })
  await service.initialize()
  try {
    const bridge = service.bridge({ cwd, sessionId: 's', turnId: 't' })
    assert.ok((await bridge.call('media_generate_video', video)).success)
    await service.settle()
    assert.deepEqual([posts, polls, downloads], [1, 6, 6])
    const [job] = service.projectJobs(cwd)
    assert.equal(job.state, 'interrupted')
    assert.equal(job.resume, true)
    assert.match(job.phase, /下载多次中断/)
    await fs.writeFile(join(cwd, video.outputPath), 'user file')
    await service.resume(cwd, job.id)
    await service.settle()
    assert.equal(await fs.readFile(join(cwd, video.outputPath), 'utf8'), 'user file')
    assert.deepEqual([posts, polls, downloads], [1, 6, 6])
  } finally {
    await service.dispose()
  }
})

test('an uncertain submission and a terminal remote failure are never replayed at startup', async t => {
  const { root, cwd } = await setup(t)
  const dir = join(root, 'jobs')
  let posts = 0, polls = 0
  const provider = new CloudMediaProvider({ novita: 'test-only' }, async (_, init) => {
    if (init?.method === 'POST') {
      if (++posts === 1) throw Error('lost response')
      return Response.json({ id: 'remote' })
    }
    polls++
    return Response.json({ status: 'expired' })
  })
  const service = new MediaService(dir, provider, { pollMs: 1 })
  await service.initialize()
  const bridge = service.bridge({ cwd, sessionId: 's', turnId: 't' })
  assert.ok((await bridge.call('media_generate_video', video)).success)
  assert.ok((await bridge.call('media_generate_video', { ...video, requestId: 'other', outputPath: 'other.mp4' })).success)
  await service.settle()
  await service.dispose()
  const next = new MediaService(dir, provider)
  await next.initialize()
  next.resumePendingVideos()
  await next.settle()
  assert.deepEqual(next.projectJobs(cwd).map(j => j.state).sort(), ['failed', 'interrupted'])
  assert.ok(next.projectJobs(cwd).every(j => !j.resume))
  assert.deepEqual([posts, polls], [2, 1])
  await next.dispose()
})

test('restarting several videos runs at most two recoveries and drains the queue once', async t => {
  const { cwd, root } = await setup(t)
  let posts = 0, active = 0, peak = 0
  const ids: string[] = []
  const dir = join(root, 'jobs')
  const original = new MediaService(dir, new CloudMediaProvider({ novita: 'test-only' }, async (_, init) =>
    init?.method === 'POST' ? Response.json({ id: 'saved-' + ++posts }) : new Response(null, { status: 401 })
  ))
  await original.initialize()
  const bridge = original.bridge({ cwd, sessionId: 's', turnId: 't' })
  for (let i = 0; i < 3; i++) {
    const result = await bridge.call('media_generate_video', { ...video, requestId: 'job' + i, outputPath: i + '.mp4' })
    assert.ok(result.success)
    await original.settle()
  }
  await original.dispose()
  const provider = new CloudMediaProvider({ novita: 'test-only' }, async (url, init) => {
    if (init?.method === 'POST') posts++
    if (String(url).startsWith('https://cdn.example/')) {
      active--
      return new Response('0000ftyp0000')
    }
    const id = new URL(String(url)).pathname.split('/').at(-1)!
    ids.push(id)
    peak = Math.max(peak, ++active)
    return ready(id)
  })
  const resumed = new MediaService(dir, provider)
  await resumed.initialize()
  resumed.resumePendingVideos()
  resumed.resumePendingVideos()
  assert.equal(resumed.projectJobs(cwd).filter(j => j.phase === '等待恢复原任务').length, 1)
  await resumed.settle()
  assert.equal(posts, 3)
  assert.ok(peak <= 2)
  assert.deepEqual(ids.sort(), ['saved-1', 'saved-2', 'saved-3'])
  assert.ok(resumed.projectJobs(cwd).every(j => j.state === 'succeeded'))
  await resumed.dispose()
})

test('transport respects Retry-After and rejects partial, oversized and invalid downloads', async () => {
  const { TransientReadError, downloadVideo } = await import('../src/main/media/providers/transport.ts')
  const url = 'https://cdn.example/result'
  const provider = new CloudMediaProvider({ novita: 'test-only' }, async () =>
    new Response(null, { status: 429, headers: { 'retry-after': '20' } }))
  await assert.rejects(provider.poll('remote'), e => e instanceof TransientReadError && e.retryAfterMs === 20000)
  for (const init of [{ status: 206 }, { headers: { 'content-length': '32' } }]) {
    await assert.rejects(downloadVideo(url, async () => new Response('0000ftyp0000', init)), TransientReadError)
  }
  await assert.rejects(downloadVideo(url, async () => new Response('wrong format')), /格式无效/)
  await assert.rejects(downloadVideo(url, async () =>
    new Response('0000ftyp0000', { headers: { 'content-length': '400000000' } })), /300 MB/)
})
