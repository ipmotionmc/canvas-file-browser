import test from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error a script without types
import { look } from '../scripts/release/storage.mjs'

const answers = (...list: [number, string?][]) => { const calls: string[][] = []; return { calls, run: (_: string, args: string[]) => { calls.push(args); const [status, text = ''] = list[Math.min(calls.length, list.length) - 1]; return { status, stdout: Buffer.from(text) } } } }
const right = (bytes: Buffer) => bytes.toString() === 'new'

test('a release goes on when the CDN cannot be reached, and stops when it serves something wrong', () => {
  const warnings: string[] = [], warn = console.warn
  console.warn = text => { warnings.push(text) }
  try {
    for (const status of [6, 7, 28, 35]) { const cdn = answers([status]); assert.equal(look('https://cdn.test/a', right, { ...cdn, tries: 12, pause: 0 }), false); assert.equal(cdn.calls.length, 1, 'no waiting for what does not answer') }
    assert.equal(warnings.length, 4)
    assert.equal(look('https://cdn.test/a', right, { ...answers([0, 'new']) }), true)
    const purged = answers([0, 'old'], [0, 'old'], [0, 'new'])
    assert.equal(look('https://cdn.test/a', right, { ...purged, tries: 12, pause: 0 }), true)
    assert.equal(purged.calls.length, 3)
    assert.throws(() => look('https://cdn.test/a', right, { ...answers([0, 'old']), tries: 2, pause: 0 }), /wrong or missing/)
    assert.throws(() => look('https://cdn.test/a', right, { ...answers([22]) }), /wrong or missing/)
    assert.equal(warnings.length, 4)
  } finally { console.warn = warn }
})
