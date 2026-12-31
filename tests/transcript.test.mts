import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type ServerResponse } from 'node:http'
import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { cues, manuscript, srt, type Transcript, type TranscriptSentence } from '../src/core/transcript.ts'
import { RemoteMediaProvider } from '../src/main/media/providers/remote.ts'
import { systemBinary } from '../src/main/media/ffmpeg.ts'
import { MediaService } from '../src/main/media/service.ts'
import { canTranscribe, fileMenu } from '../src/renderer/src/ui/fileMenu.ts'
import type { Entry } from '../src/core/types.ts'

/** One second a word. */
function sentence(at: number, words: string[], speaker?: number): TranscriptSentence {
  return { begin: at, end: at + words.length * 1000, text: words.join('').trim(), ...(speaker !== undefined && { speaker }),
    words: words.map((text, i) => ({ begin: at + i * 1000, end: at + (i + 1) * 1000, text })) }
}
const said = (...sentences: TranscriptSentence[]): Transcript => ({ sentences, speechSeconds: 9 })

test('subtitles are cut where the speaker pauses, and before a line gets too long', () => {
  const lines = cues(said(sentence(0, ['今天', '我们', '去看', '白鹭，', '它们', '在', '湖边。']), sentence(9000, ['好，', '走吧！'])))
  assert.deepEqual(lines.map(c => [c.begin, c.end, c.text]), [[0, 4000, '今天我们去看白鹭'], [4000, 7000, '它们在湖边'], [9000, 11000, '好，走吧！']])
  const long = cues(said(sentence(0, Array(30).fill('白鹭'))))
  assert.ok(long.length === 3 && long.every(c => c.text.length <= 20))
  assert.deepEqual(cues(said(sentence(0, ['Hello ', 'world.']))).map(c => c.text), ['Hello world.'])
  assert.equal(srt(said(sentence(3_661_005, ['走吧。']))), '1\n01:01:01,005 --> 01:01:02,005\n走吧\n')
  assert.deepEqual(cues(said({ begin: 0, end: 5, text: '没有逐字时间。', words: [] })).map(c => c.text), ['没有逐字时间'])
})

test('the manuscript names speakers only when there are several', () => {
  const one = manuscript('口播', said(sentence(0, ['第一句。'], 0), sentence(1000, ['第二句。'], 0)))
  assert.equal(one, '# 口播\n\n第一句。第二句。\n')
  const two = manuscript('采访', said(sentence(0, ['你好。'], 0), sentence(1000, ['请坐。'], 0), sentence(65_000, ['谢谢。'], 1)))
  assert.equal(two, '# 采访\n\n说话人 1 · 0:00\n\n你好。请坐。\n\n说话人 2 · 1:05\n\n谢谢。\n')
  assert.match(manuscript('x', said(sentence(0, ['One.']), sentence(1000, ['Two.']))), /One\. Two\./)
})

test('recordings and videos offer their words in the file menu, other files do not', () => {
  const dir: Entry = { id: 'd', name: '素材', path: '/p/素材', kind: 'dir', size: 0, mtime: 0 }
  const has = (fileType: Entry['fileType'], desktop = true) =>
    fileMenu({ x: 0, y: 0, dir, isRoot: false, target: { ...dir, id: 'f', kind: 'file', name: 'x', path: '/p/素材/x', fileType } }, { count: 0, mode: 'copy' }, true, true, desktop)
      .some(item => 'id' in item && item.id === 'transcript')
  assert.deepEqual([has('audio'), has('video'), has('image'), has('audio', false)], [true, true, false, false])
  assert.equal(canTranscribe(dir), false)
})

const token = 'client-token-0123456789-abcdef'
async function setup(t: TestContext, transcript = true) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'transcript-'))), cwd = join(root, 'project')
  await fs.mkdir(cwd)
  const seen: string[] = []
  const state = { reply: (res: ServerResponse) => { res.end(JSON.stringify({ phase: '正在转写' }) + '\n' + JSON.stringify(said(sentence(0, ['你好。'], 0), sentence(2000, ['你好。'], 1))) + '\n') } }
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part)
    if (req.url === '/v1/capabilities') return res.end(JSON.stringify({ image: true, video: true, references: true, transcript }))
    seen.push(req.url + Buffer.concat(parts).toString('latin1'))
    state.reply(res)
  })
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok))
  const media = new MediaService(join(root, 'state'), new RemoteMediaProvider({ url: 'http://127.0.0.1:' + (server.address() as { port: number }).port, token }))
  await media.initialize()
  t.after(async () => { await media.dispose(); server.closeAllConnections(); server.close(); await fs.rm(root, { recursive: true, force: true }) })
  return { cwd, seen, state, media, bridge: media.bridge({ cwd, sessionId: 's', turnId: 't' }) }
}
const ffmpeg = systemBinary('ffmpeg')
const make = (path: string, ...args: string[]) => execFileSync(ffmpeg!, ['-v', 'error', ...args, path])

test('a video becomes a manuscript and subtitles beside it, paid for once', { skip: !ffmpeg }, async t => {
  const { cwd, seen, state, media, bridge } = await setup(t)
  await fs.mkdir(join(cwd, '素材'))
  make(join(cwd, '素材/采访.mp4'), '-f', 'lavfi', '-i', 'color=s=64x64:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-shortest')
  await fs.writeFile(join(cwd, '素材/采访-文字稿.srt'), 'mine')

  const [a, b] = await Promise.all([media.transcribe(cwd, '素材/采访.mp4', true), media.transcribe(cwd, '素材/采访.mp4', true)])
  assert.deepEqual(a, { transcript: '素材/采访-文字稿 2.md', subtitles: '素材/采访-文字稿 2.srt', speechSeconds: 9, speakers: 2 })
  assert.deepEqual(b, a)
  assert.equal(seen.length, 1, 'two clicks are one job')
  assert.match(seen[0], /"seconds":[34],"speakers":true/)
  assert.match(seen[0], /filename="recording\.m4a"\r\nContent-Type: audio\/mp4/, 'the file is not called by its name')
  assert.match(await fs.readFile(join(cwd, a.transcript), 'utf8'), /说话人 2 · 0:02/)
  assert.equal(await fs.readFile(join(cwd, '素材/采访-文字稿.srt'), 'utf8'), 'mine')
  const [job] = media.projectJobs(cwd)
  assert.deepEqual([job.kind, job.state, job.outputPath], ['audio', 'succeeded', join(cwd, a.transcript)])

  // The agent is told what is already there. Once it was deleted it is made again.
  const call = async (waitSeconds?: number) => JSON.parse((await bridge.call('media_transcribe', { path: '素材/采访.mp4', speakers: true, waitSeconds })).text)
  assert.equal((await call()).transcript, a.transcript)
  assert.equal(seen.length, 1)
  await fs.rm(join(cwd, a.transcript))
  let answer!: () => void
  const reply = state.reply
  state.reply = res => { answer = () => reply(res) }
  assert.equal((await call(0)).state, 'running')
  assert.equal(media.hasActiveJobs, true)
  while (!answer) await new Promise(ok => setTimeout(ok, 10))
  answer()
  assert.equal((await call()).state, 'succeeded')
  assert.equal(seen.length, 2)
})

test('what cannot be written down is said plainly, and a failure is not repeated by asking how it went', { skip: !ffmpeg }, async t => {
  const { cwd, seen, state, media, bridge } = await setup(t)
  make(join(cwd, 'silent.mp4'), '-f', 'lavfi', '-i', 'color=s=64x64:d=1')
  await assert.rejects(media.transcribe(cwd, 'silent.mp4'), /没有声音/)
  await fs.writeFile(join(cwd, 'broken.mp3'), 'x')
  await assert.rejects(media.transcribe(cwd, 'broken.mp3'), /无法读取/)
  await assert.rejects(media.transcribe(cwd, '../state/jobs.json'), /会话目录/)
  assert.equal(seen.length, 0)

  make(join(cwd, 'a.wav'), '-f', 'lavfi', '-i', 'sine=d=1')
  state.reply = res => { res.writeHead(402).end(JSON.stringify({ error: { kind: 'failed', code: 'insufficient_media_credits', message: '媒体积分不足' } })) }
  const call = async (waitSeconds: number) => (await bridge.call('media_transcribe', { path: 'a.wav', waitSeconds })).text
  assert.match(await call(0), /running/)
  while (media.hasActiveJobs) await new Promise(ok => setTimeout(ok, 10))
  assert.match(await call(0), /媒体积分不足/)
  assert.equal(seen.length, 1)
  assert.deepEqual(await fs.readdir(cwd), ['a.wav', 'broken.mp3', 'silent.mp4'])
})

test('a service without transcription says so before anything is read', { skip: !ffmpeg }, async t => {
  const { cwd, seen, media } = await setup(t, false)
  make(join(cwd, 'a.wav'), '-f', 'lavfi', '-i', 'sine=d=1')
  await assert.rejects(media.transcribe(cwd, 'a.wav'), /还没有开启语音转文字/)
  assert.equal(seen.length, 0)
})
