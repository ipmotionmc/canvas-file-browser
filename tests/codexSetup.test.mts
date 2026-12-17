import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSetup, login, testReply } from '../src/main/agents/setup.ts'
import { chatTransport } from '../src/main/agents/codexTransport.ts'

function rpc(call: (method: string, data: any) => Promise<any>) {
  return { call, onMessage(_message: any) {}, onFailure(_error: Error) {} }
}

test('setup distinguishes missing and broken CLIs before asking for a login', async () => {
  const open = async () => { assert.fail('unexpected login') }
  const signal = new AbortController().signal
  assert.equal((await checkSetup(undefined, 'inspect', open, signal)).status, 'missing')
  const broken = { provider: 'codex' as const, available: false, executable: '/missing' }
  assert.equal((await checkSetup(broken, 'test', open, signal)).status, 'broken')
})

test('setup rejects unexpected browser destinations and waits for login completion', async () => {
  const signal = new AbortController().signal
  for (const url of ['file:///tmp/test', 'http://auth.openai.com/', 'https://auth.openai.com.bad.test/', 'https://example.com@chatgpt.com/']) {
    const fake = rpc(async () => ({ authUrl: url }))
    await assert.rejects(login(fake, async () => assert.fail(), signal), /Invalid login URL/)
  }
  const fake = rpc(async () => ({ authUrl: 'https://auth.openai.com/authorize' }))
  await login(fake, async url => {
    assert.equal(url, 'https://auth.openai.com/authorize')
    fake.onMessage({ method: 'account/login/completed', params: { success: true } })
  }, signal)
})

test('setup requires a real reply from a temporary, read-only thread', async () => {
  for (const mode of ['empty','tool','ok']) {
    const fake = rpc(async (method, params) => {
      assert.equal(params.cwd, '/temporary')
      if (method === 'thread/start') {
        assert.equal(params.ephemeral, true)
        assert.equal(params.sandbox, 'read-only')
        return { thread: { id: 'test' } }
      }
      assert.equal(method, 'turn/start')
      assert.equal(params.sandboxPolicy.type, 'readOnly')
      if (mode === 'tool') fake.onMessage({ id: 4, method: 'item/tool/call' })
      if (mode === 'ok') fake.onMessage({ method: 'item/completed', params: { item: { type:'agentMessage', text:'OK' } } })
      fake.onMessage({ method: 'turn/completed', params: { turn: { status:'completed' } } })
    })
    const result = testReply(fake, '/temporary', new AbortController().signal)
    if (mode === 'ok') await result
    else await assert.rejects(result)
  }
})

test('compatibility mode leaves API keys and custom providers untouched', async () => {
  const fake = rpc(async () => ({ config: { model_provider: 'custom' } }))
  assert.deepEqual(await chatTransport(fake, 'chatgpt'), {})
  assert.deepEqual(await chatTransport(fake, 'apiKey'), {})
})
