import { test } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { MediaService } from '../src/main/media/service.ts'
import { CloudMediaProvider } from '../src/main/media/provider.ts'
import { checkReferenceImages } from '../src/main/media/providers/referenceImage.ts'
import { referencesFor } from '../src/main/media/files.ts'

// Only the geometry in the IHDR matters to preflight. No image decode or network.
function header(width: number, height: number) {
  const data = Buffer.from('89504e470d0a1a0a0000000d4948445200000000000000000802000000', 'hex')
  data.writeUInt32BE(width, 16)
  data.writeUInt32BE(height, 20)
  return data
}

test('video input bounds include both extremes and reject cropped or unreadable files', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'canvas-image-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const file = join(root, '图.png')
  const check = async (data: Buffer) => {
    await fs.writeFile(file, data)
    return checkReferenceImages(await referencesFor(root, '', ['图.png']))
  }
  for (const [w, h] of [[300, 750], [6000, 2400], [720, 1280]]) await check(header(w, h))
  for (const [w, h] of [[1248, 408], [496, 246], [300, 751], [4500, 6001]]) {
    await assert.rejects(check(header(w, h)), new RegExp('图.png.*' + w + '×' + h))
  }
  await assert.rejects(check(Buffer.from('not an image')), /读不到参考图/)
})

test('a bad crop fails before creating a seed, staging the first reference or submitting a task', async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'canvas-crop-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const cwd = join(root, 'film')
  await fs.mkdir(cwd)
  await fs.writeFile(join(cwd, '船.png'), header(1280, 720))
  await fs.writeFile(join(cwd, '栏杆.png'), header(496, 246))
  let calls = 0
  async function unexpected(): Promise<never> {
    calls++
    throw Error('preflight must run first')
  }
  const provider = new CloudMediaProvider({ novita: 'test' }, unexpected, { stage: unexpected })
  const service = new MediaService(join(root, 'state'), provider)
  await service.initialize()
  const bridge = service.bridge({ cwd, sessionId: 'session', turnId: 'turn' })
  const limits = JSON.parse((await bridge.call('media_capabilities', {})).text).videoLimits
  assert.equal(limits.referenceImage.minSide, 300)
  const reply = await bridge.call('media_generate_video', {
    requestId: 'grip', prompt: '手握住栏杆', mode: 'reference', references: ['船.png', '栏杆.png'],
    durationSeconds: 6, outputPath: '镜头/握紧.mp4',
  })
  await service.settle()
  assert.equal(reply.success, false)
  assert.match(reply.text, /栏杆.png.*496×246.*未提交/)
  assert.equal(calls, 0)
  assert.equal(await fs.stat(join(cwd, '镜头')).catch(() => null), null)
})
