import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePreferences, replyInstruction, resolveLocale } from '../src/core/preferences.ts'
import { translate } from '../src/renderer/src/preferences/translate.ts'
import { messages } from '../src/renderer/src/preferences/messages.ts'

test('system language follows preferred supported locales, respecting script before region', () => {
  assert.equal(resolveLocale('system', ['fr', 'zh-HK', 'en-GB']), 'zh-TW')
  assert.equal(resolveLocale('system', ['zh-Hant-CN']), 'zh-TW')
  assert.equal(resolveLocale('system', ['zh-Hans-HK']), 'zh-CN')
  assert.equal(resolveLocale('system', ['zh-SG']), 'zh-CN')
  assert.equal(resolveLocale('system', ['en-US']), 'en')
  assert.equal(resolveLocale('en', ['zh-CN']), 'en')
  assert.equal(resolveLocale('system', []), 'en')
})

test('preferences reject invalid persisted values without discarding valid controls', () => {
  const defaults = parsePreferences(null)
  assert.equal(defaults.theme, 'system')
  assert.equal(defaults.language, 'system')
  assert.equal(defaults.replyLanguage, 'auto')
  assert.deepEqual(
    parsePreferences({ theme: 'blue', zoomSpeed: 0, language: 'fake', grid: 'no', extra: 22 }),
    defaults
  )
  assert.deepEqual(
    parsePreferences({ theme: 'dark', snapToNodes: false, showMinimap: false, wheelMode: 'mouse' }),
    { ...defaults, theme: 'dark', snapToNodes: false, showMinimap: false, wheelMode: 'mouse' }
  )
  assert.equal(replyInstruction(), '')
  assert.match(replyInstruction('en'), /English/)
})

test('translations cover both target locales and leave unknown text untouched', () => {
  assert.equal(translate('zh-TW', '设置'), '設定')
  assert.equal(translate('en', '新建会话'), 'New chat')
  assert.equal(translate('en', '开场镜头.md'), '开场镜头.md')
  assert.equal(translate('en', 'constructor'), 'constructor')
  for (const [source, [en, tw]] of Object.entries(messages)) {
    assert.ok(source.trim() && en.trim() && tw.trim(), source)
    assert.equal(translate('zh-CN', source), source)
    assert.doesNotMatch(en, /\p{Script=Han}/u, source)
  }
})

import { hiddenFolder, hiddenInProject } from '../src/core/folderVisibility.ts'
test('folder rules default on, allow an empty list and match only whole directory names', () => {
  assert.ok(parsePreferences({}).hiddenFolders.includes('node_modules'))
  assert.deepEqual(parsePreferences({ hiddenFolders: [] }).hiddenFolders, [])
  const names = parsePreferences({ hiddenFolders: [' 图片 ', '图片', 'Café', null, '', 'a/b', '.canvas', '*'] }).hiddenFolders
  assert.deepEqual(names, ['图片', 'Café'])
  assert.ok(hiddenFolder({ kind: 'dir', name: 'Cafe\u0301' }, new Set(names)))
  assert.ok(!hiddenFolder({ kind: 'file', name: '图片' }, new Set(names)))
  assert.ok(hiddenInProject('/root/sub/图片/a.mp4', 'file', '/root', names))
  assert.ok(!hiddenInProject('/root/sub/图片', 'file', '/root', names))
  assert.ok(!hiddenInProject('/root/sub/图片2', 'dir', '/root', names))
  assert.ok(!hiddenInProject('/root/图片', 'dir', '/root/图片', names))
  assert.ok(hiddenInProject('C:\\root\\图片', 'dir', 'C:\\root', names))
})
