import test from 'node:test'
import assert from 'node:assert/strict'
import { typedAddress } from '../src/core/browser.ts'
import { browserBridge, type BrowserRequest } from '../src/main/douyin/agent.ts'

test('the address bar takes any site, however it is typed or pasted', () => {
  const same = { 'example.com': 'https://example.com/', ' https://example.com/a?b=1#c ': 'https://example.com/a?b=1#c', 'http://example.com': 'http://example.com/',
    'example.com:8443/x': 'https://example.com:8443/x', 'localhost:3000': 'http://localhost:3000/', '127.0.0.1:8797/a/': 'http://127.0.0.1:8797/a/',
    'example.com/?next=https://other.test/': 'https://example.com/?next=https://other.test/',
    // Texts that applications put on the clipboard.
    '2.56 复制打开抖音，看看【作品】 https://v.douyin.com/abc123/ EhB:/ 05/17': 'https://v.douyin.com/abc123/',
    '一条笔记 http://xhslink.com/a/Bc12，复制本条信息，打开【小红书】查看': 'http://xhslink.com/a/Bc12', '【视频】https://b23.tv/xyz': 'https://b23.tv/xyz', '看看https://example.com/a吧': null }
  for (const [typed, address] of Object.entries(same)) if (address) assert.equal(typedAddress(typed), address, typed)
  for (const wrong of ['', 'file:///etc/hosts', 'javascript:alert(1)', 'mailto:a@b.c', 'two words', 'https://user:pass@example.com/']) assert.equal(typedAddress(wrong), null, wrong)
})

test('opening is for any site, and only collecting is about one', async () => {
  const asked: BrowserRequest[] = [], tool = browserBridge(async (request) => { asked.push(request); return { opened: request.url! } }, '/x', new AbortController().signal)
  for (const url of ['https://example.com/a', 'example.org', undefined]) assert.ok((await tool({ kind: 'open', url })).success)
  assert.deepEqual(asked.map((r) => r.url), ['https://example.com/a', 'https://example.org/', 'https://www.douyin.com/'])
  assert.match((await tool({ kind: 'open', url: 'file:///etc/hosts' })).text, /有效的网址/)
  assert.match((await tool({ kind: 'comments', url: 'https://example.com/' })).text, /抖音/)
})
