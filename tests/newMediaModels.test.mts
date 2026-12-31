import test from 'node:test'
import assert from 'node:assert/strict'
import { AUTO_DURATION, defaultRatio, minVideoSeconds, modelIssue, modelReferenceIssue, priceKey } from '../src/core/mediaModels.ts'
import { offered, upstreamModel } from '../src/main/media/providers/routes.ts'
import { fit, parametersOf, ratiosOf, sizeLabel } from '../src/renderer/src/workbench/generation.ts'
import { mediaModel } from '../src/core/mediaModels.ts'

test('PixVerse V7: a first frame only, its shape kept, and a length always given', () => {
  assert.equal(defaultRatio('pixverse-v7', 'frames'), 'auto')
  assert.equal(defaultRatio('pixverse-v7', 'reference'), '16:9')
  assert.equal(modelReferenceIssue('pixverse-v7', 'frames', ['image']), undefined)
  assert.match(modelReferenceIssue('pixverse-v7', 'frames', ['image', 'image'])!, /只支持首帧/)
  assert.match(modelIssue('pixverse-v7', { seconds: AUTO_DURATION })!, /需要指定时长/)
  assert.equal(modelIssue('pixverse-v7', { seconds: 3, size: '2k' }), undefined)
  assert.match(modelIssue('pixverse-v7', { seconds: 61 })!, /3–60/)
  assert.equal(minVideoSeconds, 3)
  assert.equal(sizeLabel('2k'), '2K')
})

test('GPT Image 2: a quality tier besides the size, in its price too', () => {
  assert.equal(modelIssue('gpt-image-2', { size: '4K', ratio: '21:9', quality: 'high' }), undefined)
  assert.match(modelIssue('gpt-image-2', { quality: 'ultra' })!, /不支持质量/)
  assert.match(modelIssue('nano-banana-2', { quality: 'high' })!, /不支持选择质量/)
  assert.equal(priceKey('gpt-image-2', '2K'), '2K/medium')
  assert.equal(priceKey('gpt-image-2', '2K', 'low'), '2K/low')
  assert.equal(priceKey('nano-banana-2', '2K'), '2K')
})

test('the workbench keeps choices valid across models', () => {
  const base = { model: 'gpt-image-2', ratio: '8:1', size: '512', quality: '', seconds: 8, sound: true, lastFrame: false, thinking: false, search: false, speechRate: 0, pitch: 0, loudness: 0, subtitles: false }
  const g = fit(base)
  assert.deepEqual([g.ratio, g.size, g.quality], ['16:9', '2K', 'medium'])
  assert.deepEqual(parametersOf('image', { ...g, quality: 'high' }, 0), { aspectRatio: '16:9', imageSize: '2K', quality: 'high' })
  const nano = fit({ ...g, model: 'nano-banana-2', quality: 'high' })
  assert.equal(nano.quality, '')
  assert.equal('quality' in parametersOf('image', { ...nano, quality: 'high' }, 0), false, 'a tier the model lacks is not sent')
  const pix = fit({ ...base, model: 'pixverse-v7', size: '4k', seconds: AUTO_DURATION })
  assert.deepEqual([pix.size, pix.seconds], ['720p', 8])
  assert.deepEqual(ratiosOf('frames', mediaModel('pixverse-v7')!), ['auto'])
})

test('keys on this computer only run the request shapes written here', () => {
  assert.equal(offered('novita', 'image').includes('gpt-image-2'), false)
  assert.equal(offered('novita', 'image').includes('nano-banana-2'), true)
  assert.throws(() => upstreamModel('novita', 'gpt-image-2'), /未提供此模型/)
})

test('PixVerse V7 is the default video model where the service offers it', async () => {
  const { offeredDefault, legacyModel } = await import('../src/core/mediaModels.ts')
  assert.equal(offeredDefault('video'), 'pixverse-v7')
  assert.equal(offeredDefault('video', ['nano-banana-2', 'pixverse-v7', 'seedance-2.0']), 'pixverse-v7')
  assert.equal(offeredDefault('video', ['nano-banana-2', 'seedance-2.6', 'seedance-2.0']), 'seedance-2.0', 'no PixVerse key: the backup')
  assert.equal(offeredDefault('video', ['seedance-2.6']), 'seedance-2.6')
  assert.equal(offeredDefault('image', ['gpt-image-2']), 'gpt-image-2')
  // Jobs saved without a model were made before the switch.
  assert.equal(legacyModel.video, 'seedance-2.0')
})
