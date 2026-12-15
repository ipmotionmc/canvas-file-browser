import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionLayout, chatLayout } from '../src/renderer/src/workbench/sessionLayout.ts'
import { parsePreferences } from '../src/core/preferences.ts'

test('sidebar width and visibility survive restart, with responsive defaults for older profiles', () => {
  const settings = parsePreferences({ language: 'en', showSessionList: false, sessionListWidth: 306 })
  const saved = parsePreferences(JSON.parse(JSON.stringify(settings)))
  assert.equal(saved.showSessionList, false)
  assert.equal(saved.sessionListWidth, 306)
  for (const invalid of [null, -8, '280', 0, NaN, Infinity, 381]) {
    assert.equal(parsePreferences({sessionListWidth:invalid}).sessionListWidth, null)
  }
  assert.equal(parsePreferences({}).showSessionList, true)
  assert.equal(sessionLayout(1300, true, true, null).width, 221)
  assert.equal(sessionLayout(1300, true, false, null).width, 203)
})

test('a smaller window limits the live sidebar without losing the preferred width', () => {
  const saved = 360
  for (const viewport of [851, 920, 1024, 1152, 1440, 1920]) {
    const { width, max } = sessionLayout(viewport, true, true, saved)
    const chat = chatLayout(viewport, width, 560)
    assert.ok(viewport - chat.width - width >= 290)
    assert.ok(chat.width >= 320 && chat.width <= 560)
    assert.ok(width >= 205 && width <= max && max <= 380)
  }
  assert.equal(sessionLayout(1440, true, true, saved).width, saved)
  assert.equal(sessionLayout(900, false, false, saved).width, saved)
})

test('both dividers use available pixels rather than an independent CSS cap', () => {
  assert.equal(chatLayout(1200, 200, 555).width,555)
  assert.equal(chatLayout(990, 340, 555).width,360)
  assert.equal(chatLayout(990, 0, 555).width,555)
  assert.equal(sessionLayout(990, true, false, 380).width,380)
  assert.equal(sessionLayout(851, true, false, 380).width,241)
  assert.equal(sessionLayout(800, true, false, null).width,218)
  assert.equal(sessionLayout(800, true, false, 362).width,362)
  assert.equal(chatLayout(800, 362, 555).width,510)
  assert.equal(sessionLayout(320, true, false, 380).width,272)
})
