import test from 'node:test'
import assert from 'node:assert/strict'
import { plainUserAgent } from '../src/main/browserIdentity.ts'

test('the built-in browser presents itself as plain Chrome', () => {
  assert.equal(
    plainUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) 唐伯虎/44.4.5 Chrome/152.0.7977.130 Electron/44.4.5 Safari/537.36'),
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
  )
  assert.equal(
    plainUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Canvas File Browser/0.1.4 Chrome/152.0.7977.130 Electron/44.4.5 Safari/537.36'),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
  )
  const plain = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36'
  assert.equal(plainUserAgent(plain), plain)
})
