import test from 'node:test'
import assert from 'node:assert/strict'
import { Gateway, TransientReadError } from '../src/main/media/providers/transport.ts'
import { MediaError } from '../src/main/media/files.ts'

test('a submission deadline during a response stream is reported as ambiguous without resubmission', async () => {
  let calls = 0
  const gateway = new Gateway('https://example.test', 'test', async (_, options) => {
    calls++
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"id":'))
          options!.signal!.addEventListener('abort', () => controller.error(options!.signal!.reason), {
            once: true,
          })
        },
      })
    )
  })
  const active = setTimeout(() => {}, 2000)
  try {
    await assert.rejects(gateway.json('/image', {}, { submission: true, timeout: 20 }), (error) => {
      assert.ok(error instanceof MediaError && error.uncertain)
      assert.match(error.message, /超过 1 秒.*未确认结果/)
      assert.doesNotMatch(error.message, /大小|格式/)
      return true
    })
    assert.equal(calls, 1)
  } finally {
    clearTimeout(active)
  }
})
test('truncated polls stay retryable while response limits and malformed JSON are distinct', async () => {
  const gateway = new Gateway('https://example.test', 'test', async () => new Response('bad'))
  await assert.rejects(gateway.json('/image', {}, { submission: true, maxBytes: 1 }), /大小限制/)
  await assert.rejects(gateway.json('/image', {}, { submission: true }), /格式无效/)
  const read = new Gateway(
    'https://example.test',
    'test',
    async () => new Response('{}', { headers: { 'content-length': '2048' } })
  )
  await assert.rejects(read.json('/poll'), TransientReadError)
})
