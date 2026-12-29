import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentEvent, AgentSession } from '../src/core/agent.ts'
import type { PhoneSessionEvent } from '../src/core/phone.ts'
import type { Tab } from '../src/main/httpHost.ts'
import { phoneConversations } from '../src/main/phone/conversations.ts'
import { phoneDevices } from '../src/main/phone/devices.ts'
import { FileOperations } from '../src/main/fileOperations.ts'
import { phoneAgent } from '../src/renderer/src/sources/phoneAgent.ts'
import { qrCode } from '../src/core/qr.ts'
import { deviceName, phoneChannels, phoneEvents, privateAddress } from '../src/core/phone.ts'

test('the code has the size, finders and timing of its version, and refuses what does not fit', () => {
  const code = qrCode('http://192.168.31.128:8799/#pair=0123456789abcdef0123456789abcdef')
  assert.equal(code.length, 37)
  assert.ok(code.every(row => row.length === 37))
  for (const [r, c] of [[0, 0], [0, 30], [30, 0]]) assert.deepEqual(code.slice(r, r + 7).map(row => row.slice(c, c + 7).map(Number).join('')), ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'])
  assert.deepEqual(code[6].slice(8, 29).map(Number).join(''), '101010101010101010101')
  assert.equal(qrCode('a').length, 21)
  assert.throws(() => qrCode('a'.repeat(300)), /Too long/)
})
test('phones are named by their model and only private networks count', () => {
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit'), 'iPhone')
  assert.equal(deviceName('Mozilla/5.0 (Linux; Android 16; Pixel 9 Build/AP1A) AppleWebKit'), 'Pixel 9')
  assert.equal(deviceName('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit'), 'Android')
  for (const address of ['192.168.1.2', '10.0.0.1', '172.20.1.1', '::ffff:192.168.1.9']) assert.ok(privateAddress(address), address)
  for (const address of ['8.8.8.8', '172.40.0.1', '100.64.0.1', '2001:db8::1', '']) assert.ok(!privateAddress(address), address)
})
test('accounts, keys, tools and switches never open to phones', () => {
  for (const channel of phoneChannels) assert.doesNotMatch(channel, /^(account|media|updates|phone|recording|history|browser|ipvise|menu):|install|enable|develop|autoApprove|setup|pickRoot|trash|reveal|fs:open/i)
  assert.ok([...phoneEvents].every(name => !/^(account|browser|updates|phone):/.test(name)))
})
test('a phone hears only what changed in the conversation it reads, and catches up when it missed something', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const text = (id: string, body: string) => ({ id, role: 'assistant' as const, text: body, at: 1 })
  const talk = { id: 's', title: '分镜', provider: 'codex' as const, cwd: '/p', projectRoot: '/p', createdAt: 1, updatedAt: 1, status: 'running' as const, activity: '', messages: Array.from({ length: 500 }, (_, i) => text('m' + i, '第 ' + i + ' 条')), requests: [], changes: [] } as unknown as AgentSession
  const sent: PhoneSessionEvent[][] = [[], []], hear: ((event: unknown, value: PhoneSessionEvent) => void)[] = []
  const tabs = sent.map((list, i) => ({ send: (_channel: string, event: PhoneSessionEvent) => { const copy = JSON.parse(JSON.stringify(event)); list.push(copy); hear[i]?.(null, copy) } }) as unknown as Tab)
  const talks = phoneConversations(() => tabs, id => id === 's' ? talk : undefined)
  assert.throws(() => talks.open(tabs[0], 'x'), /找不到/)
  const events: AgentEvent[] = []
  let calls = 0
  const agent = phoneAgent({ snapshot: async () => ({ sessions: [talks.head(talk)], installations: [] }) } as unknown as Window['desktop']['agent'],
    { on: (_channel, listener) => { hear[0] = listener }, invoke: async (_channel, id) => { calls++; return JSON.parse(JSON.stringify(talks.open(tabs[0], id as string))) }, send() {}, removeListener() {} })
  agent.onEvent(event => { events.push(event) })
  assert.equal((await agent.snapshot()).sessions[0].partial, true)
  const change = () => { talks.event({ type: 'session', session: talk }); talks.event({ type: 'session', session: talk }); t.mock.timers.tick(300) }
  // Nobody reads it yet: a line for the list, without a single message.
  change()
  assert.equal(sent[0].length, 1); assert.ok(JSON.stringify(sent[0][0]).length < 400)
  await agent.open('s')
  assert.equal(events.at(-1)!.session.messages.length, 500)
  talk.messages.at(-1)!.text = '第 499 条，写长了'; talk.messages.push(text('m500', '新的'))
  change()
  assert.deepEqual([sent[0].at(-1)!.patch!.from, sent[0].at(-1)!.patch!.messages.length], [499, 2])
  assert.equal(sent[1].at(-1)!.patch, undefined, 'the other phone reads something else')
  assert.deepEqual(events.at(-1)!.session.messages, talk.messages)
  assert.equal(events.at(-1)!.session.partial, undefined)
  // One change is lost on the way. The next one does not fit, so the conversation is read again.
  const listen = hear[0]; hear[0] = () => {}
  talk.messages.push(text('m501', '没收到')); change(); hear[0] = listen
  talk.messages.push(text('m502', '收到')); change()
  await new Promise(done => setImmediate(done))
  assert.equal(calls, 2)
  assert.deepEqual(events.at(-1)!.session.messages, talk.messages)
  talk.messages.length = 10; change()
  assert.deepEqual(events.at(-1)!.session.messages, talk.messages, 'a shorter conversation as well')
  talks.close()
})
test('a pass is given once, after an answer at the computer, and survives a restart as a hash', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'phones-')); t.after(() => rmSync(dir, { recursive: true, force: true }))
  let now = 1e12
  const phones = phoneDevices(dir, () => now), code = phones.code()
  assert.equal(phones.ask('0'.repeat(32), 'x', ''), undefined)
  const request = phones.ask(code, 'iPhone', '192.168.1.9')!
  assert.match(request.number, /^\d{4}$/)
  assert.equal(phones.ask(code, 'x', ''), undefined, 'a code works once')
  assert.deepEqual(phones.collect(request.id), { state: 'waiting' })
  phones.answer(request.id, true)
  const got = phones.collect(request.id)
  assert.ok(got.state === 'allowed')
  assert.deepEqual(phones.collect(request.id), { state: 'gone' })
  assert.ok(!readFileSync(join(dir, 'phones.json'), 'utf8').includes(got.token))
  const again = phoneDevices(dir, () => now), id = again.find(got.token)!
  assert.ok(id); assert.equal(again.find('0'.repeat(64)), undefined)
  again.remove(id); assert.equal(again.find(got.token), undefined)
  const no = phones.ask(phones.code(), 'Pixel', '')!; phones.answer(no.id, false)
  assert.deepEqual(phones.collect(no.id), { state: 'denied' })
  const late = phones.code(); now += 6 * 60_000
  assert.equal(phones.ask(late, 'x', ''), undefined, 'and only for minutes')
  assert.ok(phones.find(got.token)); now += 91 * 864e5
  assert.equal(phones.find(got.token), undefined, 'a phone that stayed away has to ask again')
})
test('what a phone sends arrives whole or not at all, and never replaces a file', async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'receive-'))), root = join(dir, 'project'); mkdirSync(root); t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = new FileOperations(() => root, { read: async () => ({ paths: [], token: null }), write: async () => {}, clear: async () => {} }, async () => {})
  const from = async function* (...parts: string[]) { for (const part of parts) yield Buffer.from(part) }
  assert.equal(await files.receive(root, '照片.jpg', from('a', 'bc'), 3), join(root, '照片.jpg'))
  const second = await files.receive(root, '照片.jpg', from('other'))
  assert.notEqual(second, join(root, '照片.jpg')); assert.equal(readFileSync(join(root, '照片.jpg'), 'utf8'), 'abc')
  await assert.rejects(files.receive(root, 'cut.jpg', from('ab'), 3), /中断/)
  await assert.rejects(files.receive(root, 'cut.jpg', (async function* () { yield Buffer.from('ab'); throw Error('gone') })()), /gone/)
  for (const name of ['../x', '.hidden', 'a/b', '']) await assert.rejects(files.receive(root, name, from('x')), /文件名/)
  await assert.rejects(files.receive(dir, 'x', from('x')), /素材库/)
  assert.deepEqual(readdirSync(root).length, 2, 'nothing half done stays behind')
})
