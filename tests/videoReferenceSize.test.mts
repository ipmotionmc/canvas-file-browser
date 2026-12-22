import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { videoSizeIssue } from '../src/core/referenceVideo.ts'
import { referencesFor, validateReferences } from '../src/main/media/files.ts'
import { CloudMediaProvider } from '../src/main/media/provider.ts'
import { MediaService } from '../src/main/media/service.ts'

const pixels = { minPixels: 407696, maxPixels: 8295044 }

test('only the selected gateway imposes its pixel range, inclusive in either orientation', () => {
  assert.equal(new CloudMediaProvider({ videoProvider: 'novita' }).capabilities().referenceVideo, undefined)
  const limits = new CloudMediaProvider({ videoProvider: 'ppio' }).capabilities().referenceVideo!
  assert.deepEqual(limits, pixels)
  for (const [w, h] of [[1280, 720], [720, 1280], [614, 664], [3326, 2494]]) {
    assert.equal(videoSizeIssue('片段', w, h, limits), undefined)
  }
  assert.match(videoSizeIssue('动作', 768, 432, limits)!, /动作.*768×432.*过低/)
  assert.match(videoSizeIssue('动作', 3328, 2494, limits)!, /过高/)
})

test('probe detects invalid dimensions before single shots or any earlier shot in a batch can be submitted', async (t) => {
  const run = promisify(execFile)
  for (const tool of ['ffmpeg', 'ffprobe']) {
    try {
      await run(tool, ['-version'])
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return t.skip(tool + ' unavailable')
      throw error
    }
  }
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'canvas-geometry-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const cwd = join(root, 'film')
  await fs.mkdir(cwd)
  for (const size of ['768x432', '1280x720']) {
    await run('ffmpeg', ['-v','error','-f','lavfi','-i','color=s=' + size + ':d=3:r=2','-c:v','mpeg4',join(cwd, size + '.mp4')])
  }
  const good = await referencesFor(cwd, '', ['1280x720.mp4'])
  assert.deepEqual([good[0].duration, good[0].width, good[0].height], [3, 1280, 720])
  validateReferences('video', good, 'reference', pixels)
  validateReferences('video', await referencesFor(cwd, '', ['768x432.mp4']), 'reference')
  let calls = 0
  async function unexpected(): Promise<never> {
    calls++
    throw new Error('unexpected network call')
  }
  const provider = new CloudMediaProvider({ ppio: 'test', videoProvider: 'ppio' }, unexpected, { stage: unexpected })
  const service = new MediaService(join(root, 'state'), provider)
  await service.initialize()
  const bridge = service.bridge({ cwd, sessionId: 'session', turnId: 'turn' })
  assert.deepEqual(JSON.parse((await bridge.call('media_capabilities', {})).text).videoLimits.referenceVideo, pixels)
  const invalid = { outputPath: '镜头/02.mp4', prompt: '引水', durationSeconds: 6, references: ['768x432.mp4'] }
  const valid = { ...invalid, outputPath: '镜头/01.mp4', references: ['1280x720.mp4'] }
  for (const result of [
    await bridge.call('media_generate_video', { ...invalid, requestId: 'one', mode: 'reference' }),
    await bridge.call('media_sequence', { requestId: 'batch', shots: [{ video: valid }, { video: invalid }] }),
  ]) {
    assert.equal(result.success, false)
    assert.match(result.text, /768x432.mp4.*768×432.*1280×720.*未提交/)
  }
  await service.settle()
  assert.equal(calls, 0)
  assert.deepEqual((await fs.readdir(cwd)).sort(), ['1280x720.mp4', '768x432.mp4'])
})
