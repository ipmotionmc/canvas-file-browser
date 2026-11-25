import test from 'node:test'
import assert from 'node:assert/strict'
import { folderOpen, siblingsOpen } from '../src/renderer/src/canvas/zoomTier.ts'
import { fitName, wrapName } from '../src/renderer/src/canvas/nameFit.ts'

test('siblings open together by median width, with hysteresis', () => {
  assert.equal(siblingsOpen(false, [120, 280, 300], 260), true)
  assert.equal(siblingsOpen(false, [120, 150, 300], 260), false)
  assert.equal(siblingsOpen(true, [200, 210, 220], 260), true, 'stays open above 75%')
  assert.equal(siblingsOpen(true, [150, 180, 190], 260), false)
})

test('a folder follows its siblings, with a floor and a ceiling', () => {
  assert.equal(folderOpen(false, 140, 260, true), true, 'small member opens with its group')
  assert.equal(folderOpen(false, 100, 260, true), false, 'too small to open even with its group')
  assert.equal(folderOpen(false, 400, 260, false), false, 'closed group keeps mid-sized members closed')
  assert.equal(folderOpen(false, 700, 260, false), true, 'a very large member opens on its own')
  assert.equal(folderOpen(false, 270, 260), true, 'the root uses its own threshold')
  assert.equal(folderOpen(true, 200, 260), true)
})

const measure = (s: string) => [...s].length * 10

test('long names keep both ends and the extension on one line', () => {
  assert.equal(fitName('01_人物设定.md', 200, measure), '01_人物设定.md')
  const short = fitName('IMG_20240301_0012.jpg', 120, measure)
  assert.ok(short.endsWith('.jpg') && short.includes('…') && measure(short) <= 120, short)
  assert.ok(short.startsWith('IMG'))
  assert.ok(measure(fitName('abc.verylongextension', 30, measure)) <= 30)
})

test('names wrap to two lines before shortening', () => {
  assert.deepEqual(wrapName('01_人物设定.md', 60, measure), ['01_人物设', '定.md'])
  const lines = wrapName('咖啡店场景参考_最终版本_v3.jpg', 80, measure)
  assert.equal(lines.length, 2)
  assert.ok(lines[1].endsWith('.jpg') && lines.every(l => measure(l) <= 80), lines.join('|'))
  assert.deepEqual(wrapName('a.png', 80, measure), ['a.png'])
})
