import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionLayout } from '../src/renderer/src/workbench/sessionLayout.ts'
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
    assert.ok(viewport - Math.min(560, Math.ceil(viewport * .4)) - width >= 290)
    assert.ok(width >= 205 && width <= max && max <= 380)
  }
  assert.equal(sessionLayout(1440, true, true, saved).width, saved)
  assert.equal(sessionLayout(900, false, false, saved).width, saved)
})
