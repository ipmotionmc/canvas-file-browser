import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { RemoteMediaProvider, serviceAddress } from '../src/main/media/providers/remote.ts'
import { SubmissionLimited, TransientReadError } from '../src/main/media/providers/transport.ts'
import { createProvider, CloudMediaProvider } from '../src/main/media/provider.ts'
import { MediaService } from '../src/main/media/service.ts'
import { MediaError } from '../src/main/media/files.ts'
import { loadMediaConfig } from '../src/main/media/credentials.ts'

const token = 'client-token-0123456789-abcdef'
type Reply = (res: ServerResponse, body: string, req: IncomingMessage) => void
async function setup(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'media-remote-'))), cwd = join(root, 'project')
  await fs.mkdir(cwd)
  const seen: { path: string; body: string }[] = []
  const replies: Record<string, Reply> = {
    '/v1/capabilities': res => res.end(JSON.stringify({ image: true, video: true, references: true })),
  }
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part)
    const body = Buffer.concat(parts).toString()
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end('{}')
    seen.push({ path: req.url!, body })
    replies[decodeURIComponent(req.url!)](res, body, req)
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  t.after(async () => { server.closeAllConnections(); server.close(); await fs.rm(root, { recursive: true, force: true }) })
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  return { root, cwd, url, seen, replies, server, provider: new RemoteMediaProvider({ url, token }) }
}
const lines = (...values: unknown[]): Reply => res => res.end('\n' + values.map(v => JSON.stringify(v)).join('\n\n') + '\n')
const image = { requestId: 'r', prompt: '参考 @a.png 画湖', outputPath: 'x.png', aspectRatio: '3:4' as const, imageSize: '2K' as const }

test('the service receives resolved prompts and files, and returns pictures and progress', async t => {
  const { cwd, provider, seen, replies } = await setup(t)
  const path = join(cwd, 'a.png')
  await fs.writeFile(path, 'picture-bytes')
  const refs = [{ path, relativePath: 'a.png', mime: 'image/png', kind: 'image' as const, bytes: 13 }]
  replies['/v1/images'] = lines({ mime: 'image/png', data: Buffer.from('result').toString('base64') })
  const result = await provider.image(image, refs)
  assert.equal(result.data.toString(), 'result')
  assert.match(seen[0].body, /"aspectRatio":"3:4","imageSize":"2K"/)
  assert.match(seen[0].body, /Image 1/)
  assert.match(seen[0].body, /Content-Type: image\/png\r\n\r\npicture-bytes/)
  assert.doesNotMatch(seen[0].body, new RegExp(cwd))
  const phases: string[] = []
  replies['/v1/videos'] = lines({ phase: '上传' }, { phase: '提交' }, { id: 'ppio:task' })
  assert.equal(await provider.video({ requestId: 'v', prompt: 'x', mode: 'text', outputPath: 'v.mp4', durationSeconds: 5 }, [], p => phases.push(p)), 'ppio:task')
  assert.deepEqual(phases, ['上传', '提交'])
  replies['/v1/videos/ppio:task'] = replies['/v1/videos/novita:old'] = res => res.end('{"state":"running"}')
  assert.deepEqual(await provider.poll('ppio:task', 'novita'), { state: 'running' })
  await provider.poll('old', 'novita')
})

test('options, tasks on Ark and audio cross the service boundary', async t => {
  const { provider, seen, replies } = await setup(t)
  replies['/v1/videos'] = lines({ id: 'volcengine:task' })
  replies['/v1/videos/volcengine:task'] = res => res.end('{"state":"failed","reason":"提示"}')
  const id = await provider.video({ requestId: 'v', prompt: 'x', mode: 'frames', model: 'seedance-2.6', returnLastFrame: true, outputPath: 'v.mp4', durationSeconds: -1 }, [], () => {})
  assert.match(seen[0].body, /"model":"seedance-2.6","durationSeconds":-1,"frames":true,"returnLastFrame":true/)
  // An older service rejects fields it does not know, so unused options are left out.
  await provider.video({ requestId: 'v', prompt: 'x', mode: 'text', outputPath: 'v.mp4', durationSeconds: 5 }, [], () => {})
  assert.doesNotMatch(seen[1].body, /frames|returnLastFrame|model/)
  assert.deepEqual(await provider.poll(id, 'ppio'), { state: 'failed', reason: '提示' })
  replies['/v1/audio'] = lines({ error: { kind: 'failed', message: '停' } })
  await assert.rejects(provider.audio({ requestId: 'a', prompt: '雨声', outputPath: 'a.WAV', speechRate: 20 }, [], () => {}), /停/)
  assert.match(seen.at(-1)!.body, /"format":"wav","speechRate":20/)
})

test('failures keep their billing meaning across the network', async t => {
  const { provider, replies, server } = await setup(t)
  const failure = async (reply: Reply) => { replies['/v1/images'] = reply; return provider.image(image, []).then(() => assert.fail(), e => e) }
  const limited = await failure(lines({ error: { kind: 'limited', message: 'x', retryAfterMs: 7000 } }))
  assert.ok(limited instanceof SubmissionLimited)
  assert.equal(limited.delayMs, 7000)
  assert.equal((await failure(lines({ error: { kind: 'failed', message: '内容限制' } }))).uncertain, false)
  assert.equal((await failure(lines({ error: { kind: 'failed', message: '超时', uncertain: true } }))).uncertain, true)
  assert.equal((await failure(res => { res.write('\n'); setTimeout(() => res.destroy(), 20) })).uncertain, true)
  assert.equal((await failure(res => res.end('\n'))).uncertain, true)
  assert.equal((await failure(res => res.writeHead(400).end('{"error":{"kind":"failed","message":"参数"}}'))).uncertain, false)
  assert.equal((await failure(res => res.writeHead(502).end('<html>'))).uncertain, true)
  replies['/v1/videos/ppio:a'] = res => res.writeHead(502).end('{"error":{"kind":"transient","message":"x","retryAfterMs":2000}}')
  const read = await provider.poll('ppio:a').catch(e => e)
  assert.ok(read instanceof TransientReadError)
  assert.equal(read.retryAfterMs, 2000)
  server.closeAllConnections()
  await new Promise(ok => server.close(ok))
  // The first request may meet a kept-alive socket that was just cut, which proves nothing about delivery.
  assert.ok(await provider.poll('ppio:a').catch(e => e) instanceof TransientReadError)
  const offline = await provider.image(image, []).catch(e => e)
  assert.ok(offline instanceof MediaError && !offline.uncertain)
})

test('availability follows the service and admission notices when it returns', async t => {
  const { root, cwd, provider, replies } = await setup(t)
  const up = replies['/v1/capabilities']
  replies['/v1/capabilities'] = res => res.writeHead(503).end()
  const service = new MediaService(join(root, 'jobs'), provider)
  await service.initialize()
  t.after(() => service.dispose())
  let changes = 0
  service.onCapabilities = () => { changes++ }
  await assert.rejects(provider.refresh(), /无法连接/)
  assert.deepEqual(service.remote, { url: provider.url, connected: false })
  replies['/v1/capabilities'] = up
  replies['/v1/images'] = lines({ mime: 'image/png', data: Buffer.from('ok').toString('base64') })
  const { bridge } = { bridge: service.bridge({ cwd, sessionId: 's', turnId: 't' }) }
  const started = JSON.parse((await bridge.call('media_generate_image', { requestId: 'one', prompt: 'lake', outputPath: 'lake.png' })).text)
  const done = JSON.parse((await bridge.call('media_job_status', { jobId: started.jobId, waitSeconds: 5 })).text)
  assert.equal(done.state, 'succeeded')
  assert.equal(await fs.readFile(join(cwd, 'lake.png'), 'utf8'), 'ok')
  assert.equal(changes, 1)
  assert.equal(service.remote?.connected, true)
})

test('a service address is preferred over local keys and never sends its token in clear text to the internet', async t => {
  const { root, url } = await setup(t)
  await fs.writeFile(join(root, '.env'), `CANVAS_MEDIA_SERVICE_URL=${url}\nCANVAS_MEDIA_SERVICE_TOKEN=${token}\nCANVAS_MEDIA_PPIO_KEY=direct-key`)
  const { credentials } = await loadMediaConfig(root)
  assert.ok(createProvider(credentials) instanceof RemoteMediaProvider)
  assert.ok(createProvider({ ppio: 'direct-key' }) instanceof CloudMediaProvider)
  await fs.writeFile(join(root, '.env'), 'CANVAS_MEDIA_SERVICE_URL=' + url)
  await assert.rejects(loadMediaConfig(root), /同时填写/)
  for (const ok of ['https://gen.example.com/', 'http://127.0.0.1:8080', 'http://192.168.1.8:8080']) serviceAddress(ok)
  for (const bad of ['http://gen.example.com', 'ftp://127.0.0.1', 'https://a:b@gen.example.com', 'x']) assert.throws(() => serviceAddress(bad))
})

test('a signed-in account pays with its own token, read when each request goes out', async t => {
  const { url, seen, replies } = await setup(t)
  let signedIn: string | null = null
  const provider = new RemoteMediaProvider({ url, token: () => signedIn ?? '' }, fetch, true)
  await assert.rejects(provider.refresh(), /登录唐伯虎账号后即可用媒体积分/)
  assert.equal(seen.length, 0, 'nothing is sent without an account')
  signedIn = token
  await provider.refresh()
  assert.equal(provider.capabilities().image, true)
  replies['/v1/images'] = (res) => res.writeHead(402).end(JSON.stringify({ error: { kind: 'failed', code: 'insufficient_media_credits', message: '媒体积分不足：这次需要 30 积分，还剩 10' } }))
  await assert.rejects(provider.image(image, []), /媒体积分不足：这次需要 30 积分/)
  signedIn = 'bd_' + '0'.repeat(64)
  await assert.rejects(provider.refresh(), /唐伯虎账号登录已失效/)
})

test('without a service or keys, generation is paid by the signed-in account', async t => {
  const { createProvider: create, useAccountForMedia } = await import('../src/main/media/provider.ts')
  const { url, seen } = await setup(t)
  process.env.CANVAS_MEDIA_ACCOUNT_URL = url
  t.after(() => { delete process.env.CANVAS_MEDIA_ACCOUNT_URL })
  useAccountForMedia(() => token)
  const provider = create({}) as RemoteMediaProvider
  assert.ok(provider instanceof RemoteMediaProvider && provider.account)
  await provider.refresh()
  assert.equal(seen[0].path, '/v1/capabilities')
  assert.ok(create({ ppio: 'own-key' }) instanceof CloudMediaProvider, 'keys on this computer still come first')
})

test("the provider's own words reach the caller when a generation fails", async t => {
  const { provider, replies } = await setup(t)
  const detail = 'HTTP 400 InvalidParameter.ReferenceAudioNoSpeech: Reference audio without speech is not supported.'
  replies['/v1/images'] = lines({ error: { kind: 'failed', message: '生成服务返回 HTTP 400，未自动重新提交', detail } })
  const failed = await provider.image(image, []).catch(e => e)
  assert.ok(failed instanceof MediaError)
  assert.equal(failed.detail, detail)
  replies['/v1/videos/ppio:b'] = res => res.end(JSON.stringify({ state: 'failed', reason: '内容审核', detail: 'failed OutputVideoSensitiveContentDetected: x' }))
  assert.deepEqual(await provider.poll('ppio:b'), { state: 'failed', reason: '内容审核', detail: 'failed OutputVideoSensitiveContentDetected: x' })
})

// The agent asked right after the client started and was told pictures were unavailable, because only the remembered answer was read.
test('the agent is told what the service offers on its first question', async t => {
  const { root, cwd, url } = await setup(t)
  const service = new MediaService(join(root, 'jobs'), new RemoteMediaProvider({ url, token }))
  await service.initialize()
  t.after(() => service.dispose())
  const caps = JSON.parse((await service.bridge({ cwd, sessionId: 's', turnId: 't' }).call('media_capabilities', {})).text)
  assert.equal(caps.image, true)
  assert.equal(caps.reason, undefined)
  const signedOut = new MediaService(join(root, 'jobs-2'), new RemoteMediaProvider({ url, token: () => '' }, fetch, true))
  await signedOut.initialize()
  t.after(() => signedOut.dispose())
  const none = JSON.parse((await signedOut.bridge({ cwd, sessionId: 's', turnId: 't' }).call('media_capabilities', {})).text)
  assert.equal(none.image, false)
  assert.match(none.reason, /登录唐伯虎账号/)
})

// A service that names references the model's way gets the marked prompt; an older one the prompt as the model reads it.
test('references are marked only for a service that renders them', async t => {
  const { cwd, provider, seen, replies } = await setup(t)
  const path = join(cwd, 'a.png')
  await fs.writeFile(path, 'picture')
  const refs = [{ path, relativePath: 'a.png', mime: 'image/png', kind: 'image' as const, bytes: 7, purpose: '人物' }]
  replies['/v1/images'] = lines({ mime: 'image/png', data: Buffer.from('ok').toString('base64') })
  const request = () => JSON.parse(/name="request"\r\n\r\n(.*?)\r\n--/s.exec(seen.at(-1)!.body)![1])
  await provider.refresh()
  await provider.image({ ...image, prompt: '参考 @a.png 画湖', model: 'gpt-image-2', quality: 'high' }, refs)
  assert.equal(request().prompt, '参考 Image 1 画湖\n\nAttached reference mapping (in attachment order):\na.png = Image 1 (人物)')
  assert.equal(request().template, undefined)
  assert.equal(request().quality, 'high')
  replies['/v1/capabilities'] = res => res.end(JSON.stringify({ image: true, video: true, references: true, prompts: 'template' }))
  await provider.refresh()
  await provider.image({ ...image, prompt: '参考 @a.png 画湖' }, refs)
  assert.deepEqual([request().prompt, request().template, request().notes], ['参考 ⟦1⟧ 画湖', true, [{ name: 'a.png', purpose: '人物' }]])
  // Something newer than this client still counts as the old shape.
  replies['/v1/capabilities'] = res => res.end(JSON.stringify({ image: true, video: true, references: true, prompts: 'something-else' }))
  await provider.refresh()
  assert.equal(provider.capabilities().image, true)
})
