import test from 'node:test'
import assert from 'node:assert/strict'
import { splitFilePath } from '../src/renderer/src/ui/pathSegments.ts'

test('POSIX path links preserve native names and point to every ancestor', () => {
  assert.deepEqual(splitFilePath('/'), [{ name: '/', path: '/' }])
  const parts = splitFilePath('/Users/zzq/分镜 #1/参考\\图.png')
  assert.deepEqual(parts.map(p => p.name), ['/', 'Users', 'zzq', '分镜 #1', '参考\\图.png'])
  assert.deepEqual(parts.map(p => p.path), ['/', '/Users', '/Users/zzq', '/Users/zzq/分镜 #1', '/Users/zzq/分镜 #1/参考\\图.png'])
  assert.equal(splitFilePath('/Users/zzq/').at(-1)?.path, '/Users/zzq')
})

test('Windows paths keep drive and network-share roots intact', () => {
  assert.deepEqual(splitFilePath('C:\\', true), [{ name: 'C:\\', path: 'C:\\' }])
  assert.deepEqual(splitFilePath('C:\\作品\\分镜.csv', true).map(p => p.path), ['C:\\', 'C:\\作品', 'C:\\作品\\分镜.csv'])
  assert.deepEqual(splitFilePath('\\\\server\\share\\作品\\预览.png', true).map(p => p.path), ['\\\\server\\share\\', '\\\\server\\share\\作品', '\\\\server\\share\\作品\\预览.png'])
})
