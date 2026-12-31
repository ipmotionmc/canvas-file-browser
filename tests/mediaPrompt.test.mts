import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { promptTemplate, referencePrompt } from '../src/main/media/providers/prompt.ts'

// The generation service renders the same cases from the marked prompt (prompt_test.go), word for word as here.
const { cases } = JSON.parse(readFileSync(new URL('../services/generation/testdata/prompts.json', import.meta.url), 'utf8'))

test('the marked prompt and the one rendered here agree with the service', () => {
  for (const c of cases) {
    const refs = c.kinds.map((kind: 'image' | 'video' | 'audio', i: number) => ({ path: '/p/' + c.notes[i].name, relativePath: c.notes[i].name, mime: '', kind, bytes: 1, ...(c.notes[i].purpose && { purpose: c.notes[i].purpose }) }))
    assert.equal(referencePrompt(c.client, refs, !!c.frames), c.numbered, c.about)
    assert.deepEqual(promptTemplate(c.client, refs), { prompt: c.template, template: true, notes: c.notes }, c.about)
  }
})

test('brackets the user typed do not become marks', () => {
  assert.equal(promptTemplate('写上 ⟦1⟧ 字样', []).prompt, '写上 [1] 字样')
})
