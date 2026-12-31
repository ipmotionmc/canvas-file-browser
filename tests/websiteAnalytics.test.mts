import test from 'node:test'
import assert from 'node:assert/strict'
import { counted, publicAddress, visit } from '../website/src/analytics.ts'

const site = 'https://www.shinghan.com/canvas/'

test('Analytics never sees what a sign-in puts in the address', () => {
  const address = site + 'account/?client=desktop&redirect_uri=http%3A%2F%2F127.0.0.1%3A51234%2Fcallback&state=secret&code_challenge=abc&device_name=Zhang-San-MacBook#code'
  assert.equal(publicAddress(address), site + 'account/')
  // The page after it gets that address as its referrer.
  assert.equal(visit('home', '唐伯虎', site, address).page_referrer, site + 'account/')
})

test('where a visit came from and the replay it opened are kept', () => {
  const id = 'recording-01234567-89ab-cdef-0123-456789abcdef'
  assert.equal(publicAddress(site + '?utm_source=weibo&case=' + id + '&email=a%40b.cn'), site + '?utm_source=weibo&case=' + id)
  assert.equal(publicAddress(site + '?case=a%40b.cn'), site)
  assert.equal(publicAddress('https://www.baidu.com/s?wd=%E5%94%90'), 'https://www.baidu.com/s')
  assert.equal(publicAddress(''), '')
  assert.equal(publicAddress('file:///Users/someone/film.html'), '')
})

test("the account page is not reported under its visitor's name", () => {
  assert.equal(visit('account', '张三 · 我的账户 · 唐伯虎', site + 'account/', '').page_title, '我的账户 · 唐伯虎')
  assert.equal(visit('docs', '画布 · 唐伯虎文档', site + 'docs/canvas/', '').page_title, '画布 · 唐伯虎文档')
})

test('only the published site is counted', () => {
  const at = (address: string) => new URL(address)
  assert.ok(counted(at(site + 'download/'), false))
  assert.ok(!counted(at(site + '?embed=1'), true))
  assert.ok(!counted(at('https://www.shinghan.com/xinghan/'), false))
  assert.ok(!counted(at('http://127.0.0.1:8775/canvas/'), false))
})
