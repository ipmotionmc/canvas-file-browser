import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePreferences } from '../src/core/preferences.ts'
import { builtins, contrast, decodeSkin, encodeSkin, maxSkins, resolveSkin } from '../src/core/skins.ts'

test('legacy theme choices resolve to the default pair and preserve existing preferences', () => {
  const old = parsePreferences({ theme: 'dark', hiddenFolders: ['private'], grid: false })
  assert.equal(old.theme, 'dark')
  assert.equal(resolveSkin(old, true).id, 'graphite')
  assert.equal(resolveSkin(old, false).id, 'jade')
  assert.deepEqual(old.hiddenFolders, ['private'])
  assert.equal(old.grid, false)
  for (const lightSkin of ['midnight', 'constructor', 'local-missing']) {
    assert.deepEqual(
      parsePreferences({ lightSkin, darkSkin: 'paper', accentColor: 'red', canvasColor: '#abcdef00' }),
      parsePreferences(null)
    )
  }
})

test('readable selection and title colors on independent canvas backgrounds', () => {
  for (const skin of builtins) {
    const options = parsePreferences({ [skin.dark ? 'darkSkin' : 'lightSkin']: skin.id })
    const { ui, board, id } = resolveSkin(options, skin.dark)
    assert.equal(id, skin.id)
    assert.equal(board.background, skin.canvas)
    for (const bg of [ui.sidebar, ui.panel]) {
      for (const ink of [ui.ink, ui.accent, ui.muted]) assert.ok(contrast(ink, bg) >= 4.5)
    }
    for (const canvasColor of [
      '#ff0000',
      '#ffffff',
      '#000000',
      '#757575',
      '#767676',
      '#777777',
      '#888888',
      '#00ff00',
    ]) {
      const result = resolveSkin({ ...options, canvasColor }, skin.dark)
      assert.deepEqual(result.ui, ui)
      assert.equal(result.board.background, canvasColor)
      for (const accentColor of [canvasColor, '#000000', '#ffffff', '#7a92c4']) {
        const b = resolveSkin({ ...options, canvasColor, accentColor }, skin.dark).board
        for (const ink of [b.title, b.secondary, b.focus]) assert.ok(contrast(ink, canvasColor) >= 4.5)
        assert.ok(contrast(b.tableInk, b.table) >= 4.5)
        assert.ok(contrast(b.onFocus, b.focus) >= 4.5)
      }
    }
  }
})

test('export contains only theme data and importing it preserves overrides as theme defaults', () => {
  for (const dark of [true, false]) {
    const settings = parsePreferences({
      darkSkin: 'midnight',
      lightSkin: 'paper',
      canvasColor: '#fedcab',
      accentColor: '#8833bb',
      hiddenFolders: ['private'],
    })
    const json = encodeSkin(settings, dark)
    assert.doesNotMatch(json, /private|Folders|lightSkin/)
    const skin = decodeSkin(json)
    assert.ok(skin)
    const local = { ...skin, id: 'local-1' }
    const prefs = parsePreferences({
      customSkins: [local, local],
      [dark ? 'darkSkin' : 'lightSkin']: local.id,
    })
    assert.deepEqual(prefs.customSkins, [local])
    assert.deepEqual(resolveSkin(prefs, dark), { ...resolveSkin(settings, dark), id: local.id })
  }
})

test('rejects corrupt theme files, URL values, invalid panel contrast, and duplicate or excessive ids', () => {
  const file = JSON.parse(encodeSkin(parsePreferences(null), false))
  for (const value of [
    { dark: true },
    { panel: '#000000' },
    { canvas: 'url(file:///test)' },
    { name: ' ' },
    { version: 2 },
  ]) {
    assert.equal(decodeSkin(JSON.stringify({ ...file, ...value })), undefined)
  }
  assert.equal(decodeSkin('{'), undefined)
  assert.equal(decodeSkin(' '.repeat(17000) + JSON.stringify(file)), undefined)
  const customSkins = Array.from({ length: maxSkins + 2 }, (_, i) => ({ ...file, id: 'local-' + i }))
  assert.equal(parsePreferences({ customSkins }).customSkins.length, maxSkins)
  assert.deepEqual(parsePreferences({ customSkins: [{ ...file, id: 'moon' }, null, 1] }).customSkins, [])
})
