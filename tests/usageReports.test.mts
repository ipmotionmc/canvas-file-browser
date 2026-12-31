import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentSession } from '../src/core/agent.ts'
import type { GenerationFact } from '../src/core/replay/generation.ts'
import { agentModelName, mediaModelName, type UsageEvent } from '../src/core/usageReports.ts'
import { countActivity } from '../src/main/usageReports/activity.ts'
import { UsageReporter, type Batch, type Sent } from '../src/main/usageReports/reporter.ts'

function place(t: { after(run: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'bohu-usage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'usage-reports.json')
}
/** A client on a computer whose clock the test turns, and what the website got from it. */
function client(file: string, version = '0.1.14') {
  const got: Batch[] = [], world = { now: Date.UTC(2027, 0, 5, 4), answer: 'done' as Sent }
  const reporter = new UsageReporter(file, { version, os: 'mac' }, async batch => { got.push(structuredClone(batch)); return world.answer }, () => world.now)
  return { reporter, got, world, names: () => got.flatMap(batch => batch.reports.map(report => report.name)) }
}

test('nothing is sent before the person was told', async t => {
  const { reporter, got } = client(place(t))
  assert.deepEqual(reporter.state, { available: true, on: true, told: false })
  reporter.used()
  await reporter.send()
  assert.equal(got.length, 0)
  reporter.tell()
  await reporter.send()
  assert.equal(got.length, 1)
  assert.match(got[0].install, /^[0-9a-f-]{36}$/)
  assert.deepEqual([got[0].version, got[0].os, got[0].reports[0].name], ['0.1.14', 'mac', 'app_open'])
})

test('turned off it forgets its number and what waits, and turned on again it is someone new', async t => {
  const file = place(t), { reporter, got } = client(file)
  reporter.tell(); reporter.used()
  await reporter.send()
  reporter.say('sign_in', {})
  reporter.turn(false)
  reporter.say('sign_in', {})
  await reporter.send()
  assert.equal(got.length, 1)
  assert.doesNotMatch(readFileSync(file, 'utf8'), /sign_in|install/)
  const later = client(file)
  assert.equal(later.reporter.state.on, false)
  later.reporter.turn(true)
  await later.reporter.send()
  assert.deepEqual(later.names(), ['app_open'])
  assert.notEqual(later.got[0].install, got[0].install)
})

test('turned off while a request is on its way, it stays forgotten', async t => {
  const file = place(t)
  let finish!: (sent: Sent) => void
  const reporter = new UsageReporter(file, { version: '0.1.14', os: 'mac' }, () => new Promise(done => { finish = done }))
  reporter.tell(); reporter.used()
  const sending = reporter.send()
  reporter.turn(false)
  finish('done')
  await sending
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { on: false, told: true, waiting: [], version: '0.1.14' })
})

test('once a day in use, and once after an update', async t => {
  const file = place(t), first = client(file)
  first.reporter.tell(); first.reporter.used(); first.reporter.used()
  await first.reporter.send()
  first.world.now += 24 * 3600_000
  first.reporter.used()
  await first.reporter.send()
  assert.deepEqual(first.names(), ['app_open', 'app_open'])
  first.reporter.save()
  const second = client(file, '0.1.15')
  second.world.now = first.world.now
  second.reporter.used()
  await second.reporter.send()
  assert.deepEqual(second.got[0].reports.map(({ name, props }) => [name, props]), [['update_done', { from: '0.1.14' }]])
  assert.equal(second.got[0].install, first.got[0].install)
})

test('without a network reports wait, over a restart too, but not for ever', async t => {
  const file = place(t), { reporter, got, world, names } = client(file)
  reporter.tell(); world.answer = 'again'
  reporter.say('sign_in', {})
  await reporter.send()
  reporter.save()
  const later = client(file)
  await later.reporter.send()
  assert.deepEqual(later.names(), ['sign_in'])
  // The same report has the same id, so the server can tell.
  assert.equal(later.got[0].reports[0].id, got[0].reports[0].id)
  assert.deepEqual(names(), ['sign_in'])
  world.now += 73 * 3600_000
  await reporter.send()
  assert.equal(got.length, 1)
  for (let n = 0; n < 400; n++) reporter.say('sign_in', {})
  world.answer = 'done'
  await reporter.send()
  assert.equal(got.slice(1).flatMap(batch => batch.reports).length, 300)
  assert.ok(got.every(batch => batch.reports.length <= 50))
})

type Said = [UsageEvent, unknown, number | undefined]
function counting() {
  const said: Said[] = [], clock = { now: 0 }
  const activity = countActivity({ say: (name, props, seconds) => { said.push([name, props, seconds]) } }, () => clock.now)
  return { said, clock, activity }
}
const session = (patch: Partial<AgentSession>) => ({
  id: 'one', title: '秘密计划', provider: 'codex', cwd: '/Users/lin/作品', createdAt: 0, updatedAt: 0, status: 'idle', activity: '', requests: [], changes: [], messages: [], ...patch,
}) as AgentSession
const asked = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i), role: 'user', text: '画一座灯塔', at: 0 })) as AgentSession['messages']

test('a conversation counts once, when its model is known', () => {
  const { said, activity } = counting()
  activity.session(session({}))
  activity.session(session({ status: 'starting', messages: asked(1) }))
  assert.equal(said.length, 0)
  activity.session(session({ status: 'running', messages: asked(1), usedModel: 'codex/gpt-6.3-astra' }))
  activity.session(session({ status: 'completed', messages: asked(1), usedModel: 'codex/gpt-6.3-astra' }))
  activity.session(session({ status: 'running', messages: asked(2), usedModel: 'codex/gpt-6.3-astra' }))
  activity.session(session({ id: 'old', status: 'running', messages: asked(7), usedModel: 'opus' }))
  assert.deepEqual(said, [['chat_start', { agent: 'codex', model: 'gpt-6.3-astra' }, undefined]])
  activity.session(session({ status: 'failed', messages: asked(2), error: '/Users/lin/作品 打不开' }))
  assert.deepEqual(said.at(-1), ['error', { area: 'agent', kind: 'codex' }, undefined])
  assert.doesNotMatch(JSON.stringify(said), /lin|灯塔|秘密/)
})

test('a generation counts at its start and its end, with the seconds between', () => {
  const { said, clock, activity } = counting()
  const fact = (state: GenerationFact['state'], jobId = 'job') => activity.generation({ jobId, kind: 'video', state, phase: '', outputPath: '作品/灯塔.mp4',
    recipe: { model: 'seedance-2.0', prompt: '海边的灯塔', ratio: '16:9', size: '720p', references: [] } })
  fact('preparing'); fact('submitted'); fact('running'); fact('running')
  clock.now = 90_000
  fact('succeeded')
  const what = { kind: 'video', model: 'seedance-2.0' }
  assert.deepEqual(said, [['generation_start', what, undefined], ['generation_end', { ...what, result: 'ok' }, 90]])
  // Taken up again after a restart: it did not start here, and stopping halfway is no end.
  fact('submitted', 'earlier'); fact('interrupted', 'earlier')
  assert.equal(said.length, 2)
  fact('failed', 'earlier')
  assert.deepEqual(said.slice(2), [['generation_end', { ...what, result: 'failed' }, undefined], ['error', { area: 'generation', kind: 'video' }, undefined]])
  assert.doesNotMatch(JSON.stringify(said), /灯塔|作品/)
})

test('only models everyone knows are named', () => {
  assert.equal(mediaModelName('gpt-image-2'), 'gpt-image-2')
  assert.equal(mediaModelName('lin-private'), 'other')
  assert.equal(mediaModelName(), 'other')
  for (const [id, name] of [['codex/gpt-6.3-astra', 'gpt-6.3-astra'], ['claude-opus-5-5', 'claude-opus-5-5'], ['claude-opus-5-5[1m]', 'claude-opus-5-5'], ['sonnet', 'sonnet'], ['lin-studio/finetune', 'other'], ['/Users/lin/model.gguf', 'other'], [undefined, 'other']] as const)
    assert.equal(agentModelName(id), name)
})

test('the website takes exactly what the client may say', () => {
  const list = /var clientReports = [^{]*\{\n([\s\S]*?)\n\}/.exec(readFileSync(new URL('../services/site/reports.go', import.meta.url), 'utf8'))![1]
  const names = [...list.matchAll(/^\t"(\w+)":/gm)].map(match => match[1]).sort()
  const events = [...readFileSync(new URL('../src/core/usageReports.ts', import.meta.url), 'utf8').split('export type UsageEvent ')[0].matchAll(/^  (\w+): \{/gm)].map(match => match[1]).sort()
  assert.deepEqual(names, events)
})
