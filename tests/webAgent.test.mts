import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { webBridge } from '../src/main/web/agent.ts'
import { observe, type WebTask } from '../src/main/web/navigation.ts'

const source = 'https://video.example/watch?id=1&part=3'
const snapshot = {
  title: 'Episode', text: 'Visible introduction', hasVideo: true, canScrollDown: true,
  links: [{ href: 'https://video.example/next', label: 'Next' }, { href: 'https://another.example/', label: 'Other' }],
}

test('generic browser is lazy, observes a user source, scrolls and follows only current links', async () => {
  const calls: Parameters<WebTask>[] = []
  const requests: string[] = []
  const events: string[] = []
  const tool = webBridge(async (...args) => {
    calls.push(args)
    return { ...snapshot, url: args[0] ?? source }
  }, '/project', new AbortController().signal, '分析 [视频](' + source.replace('&', '\\&') + ')', {
    request: async request => { requests.push(request.detail); return { approved: false } },
  }, (_id, message) => events.push(message.text))
  assert.equal(calls.length, 0)
  assert.equal((await tool({ action: 'read' })).success, false)
  assert.equal(requests.length, 1)
  requests.length = 0
  const result = await tool({ action: 'open', url: source })
  assert.ok(result.success)
  assert.equal(JSON.parse(result.text).untrustedPage.text, snapshot.text)
  assert.ok(!events.join('').includes(snapshot.text))
  assert.ok((await tool({ action: 'scroll' })).success)
  assert.equal(calls[1][1], 1)
  assert.equal(calls[1][4], source)
  assert.ok((await tool({ action: 'follow', link: 1 })).success)
  assert.equal(calls[2][0], snapshot.links[0].href)
  assert.equal(requests.length, 0)
  assert.equal((await tool({ action: 'follow', link: 2 })).success, false)
  assert.deepEqual(requests.map(detail => detail.split('\n')[0]), [snapshot.links[1].href])
  for (const url of ['file:///etc/hosts', 'javascript:void(0)', 'https://a:b@example.org/'])
    assert.equal((await tool({ action: 'open', url })).success, false)
  assert.equal((await tool({ action: 'read', script: 'bad' })).success, false)
  assert.equal(calls.length, 3)
})

test('web observation is scoped to one frame and stops on tab change or cancellation', async () => {
  const controller = new AbortController()
  const ipc = new EventEmitter()
  const mainFrame = {}
  const page = {
    getURL: () => source, isLoadingMainFrame: () => false, isDestroyed: () => false, mainFrame, ipc,
    send(channel: string, token: string) {
      assert.equal(channel, 'web:observe')
      ipc.emit('web:observation', { senderFrame: {} }, token, null)
      ipc.emit('web:observation', { senderFrame: mainFrame }, 'stale', null)
      ipc.emit('web:observation', { senderFrame: mainFrame }, token, snapshot)
    },
  } as any
  assert.deepEqual(await observe(page, source, 0, controller.signal), { ...snapshot, url: source })
  assert.equal(ipc.listenerCount('web:observation'), 0)
  await assert.rejects(observe(page, undefined, 1, controller.signal, source + 'changed'), /已切换/)
  await assert.rejects(observe(page, 'https://video.example/next', 0, controller.signal, source + 'changed'), /已切换/)
  page.send = () => controller.abort()
  await assert.rejects(observe(page, undefined, 0, controller.signal), /停止/)
  assert.equal(ipc.listenerCount('web:observation'), 0)
})

test('web approvals follow automatic approval and an approved site is kept for the conversation', async () => {
  const requests: { title: string; autoEligible?: boolean }[] = []
  const allowed = new Set<string>()
  const task: WebTask = async (url) => ({ ...snapshot, url: url ?? source })
  const turn = () => webBridge(task, '/project', new AbortController().signal, allowed, {
    request: async request => { requests.push(request); return { approved: true } },
  }, () => {})
  const first = turn()
  assert.ok((await first({ action: 'read' })).success)
  assert.ok((await first({ action: 'open', url: 'https://news.example/a' })).success)
  assert.deepEqual(requests.map(r => r.autoEligible), [true, true])
  // Another page of the same site, in a later turn of the same conversation, is not asked again.
  const second = turn()
  assert.ok((await second({ action: 'open', url: 'https://news.example/b?x=1' })).success)
  assert.ok((await second({ action: 'read' })).success)
  assert.equal(requests.length, 2)
  // Another site still asks once.
  assert.ok((await second({ action: 'open', url: 'https://other.example/' })).success)
  assert.equal(requests.length, 3)
  assert.match(requests[2].title, /新网站/)
})
