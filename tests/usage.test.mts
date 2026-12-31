import { test } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeContext } from '../src/main/agents/claude.ts'
import { codexContext } from '../src/main/agents/codex.ts'
import { band, moon, ridge } from '../src/renderer/src/usage/ridge.ts'
import { contextDetail, limitChoices, shareTokens, dayOf, rangeDays, summarizeUsage, tightest, tokensSince, tokenText, type AccountUsage, type ModelTokens } from '../src/core/usage.ts'
import { TurnMeter, UsageStore } from '../src/main/usage/store.ts'
import { Accounts, claudeAccess, claudeLimits, codexAccess, codexLimits } from '../src/main/usage/accounts.ts'
import { UsageService } from '../src/main/usage/service.ts'

const t = (input: number, output: number, cached = 0) => ({ input, output, cached })
const owner = (session = 's1', project = '/p/灯塔') => () => ({ source: 'claude' as const, session, project, title: '剪辑' })
async function store(ctx: { after(fn: () => unknown): void }) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'bohu-usage-')), value = new UsageStore(dir)
  ctx.after(async () => { value.close(); await fs.rm(dir, { recursive: true }) })
  return value
}
const all = (s: UsageStore) => s.rows(0).map((r) => [r.model, r.input, r.output])

test('totals of a whole conversation become what one turn used', async (ctx) => {
  const s = await store(ctx)
  // A new conversation: everything belongs to its first turn, also when a second result follows in the same run.
  const first = new TurnMeter(s, 'one', owner())
  first.report({ models: { opus: t(100, 10, 60) }, thread: 'T', turn: { opus: t(100, 10) } })
  first.report({ models: { opus: t(180, 20, 120), haiku: t(5, 1) }, thread: 'T', turn: { opus: t(180, 20) } })
  assert.deepEqual(all(s).sort(), [['haiku', 5, 1], ['opus', 180, 20]])
  // Resumed later, its totals start with the turns before.
  new TurnMeter(s, 'two', owner()).report({ models: { opus: t(230, 26, 150), haiku: t(5, 1) }, thread: 'T', from: 'T', turn: { opus: t(50, 6) } })
  assert.deepEqual(all(s).sort(), [['haiku', 5, 1], ['opus', 230, 26]])
  assert.equal(s.rows(0).find((r) => r.model === 'opus')!.cached, 150)
  // A provider that starts its totals over is not counted as less than nothing.
  new TurnMeter(s, 'three', owner()).report({ models: { opus: t(40, 4) }, thread: 'T', from: 'T', turn: { opus: t(40, 4) } })
  assert.deepEqual(all(s).sort(), [['haiku', 5, 1], ['opus', 270, 30]])
})

test('a conversation from before counting began adds only its new turns', async (ctx) => {
  const s = await store(ctx), meter = new TurnMeter(s, 'one', owner())
  meter.report({ models: { opus: t(9_000_000, 80_000) }, thread: 'old', from: 'old', turn: { opus: t(700, 30) } })
  assert.deepEqual(all(s), [['opus', 700, 30]])
  meter.report({ models: { opus: t(9_000_400, 80_010) }, thread: 'old', from: 'old', turn: { opus: t(1100, 40) } })
  assert.deepEqual(all(s), [['opus', 1100, 40]])
  new TurnMeter(s, 'two', owner()).report({ models: { opus: t(9_000_500, 80_020) }, thread: 'old', from: 'old', turn: { opus: t(100, 10) } })
  assert.deepEqual(all(s), [['opus', 1200, 50]])
})

test('reports of one turn replace each other and keep the context', async (ctx) => {
  const s = await store(ctx), meter = new TurnMeter(s, 'one', owner())
  for (const n of [100, 250]) meter.report({ models: { gpt: t(n, 5) }, context: { used: n, window: 1000 } })
  assert.deepEqual(all(s), [['gpt', 250, 5]])
  assert.deepEqual(s.contexts(), { s1: { used: 250, window: 1000 } })
  assert.deepEqual(tokensSince({ a: t(5, 5) }, { a: t(5, 5) }), {})
})

test('the context keeps its details, and a limit that starts out too large does not flicker', async (ctx) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'bohu-context-'))
  const service = new UsageService({ directory: dir, broadcast: () => {}, sessions: () => [], installed: () => [], produced: () => [], root: () => null })
  ctx.after(async () => { service.close(); await fs.rm(dir, { recursive: true }) })
  service.context('s', { used: 10, window: 400, compactAt: 360, parts: { talk: 10 } }, true)
  service.context('s', { used: 20, window: 1000, compactAt: 960 })
  assert.deepEqual(service.held('s'), { used: 20, window: 400, compactAt: 360 })
  service.context('m', { used: 1, window: 400, model: 'haiku' }); service.context('m', { used: 1, window: 1000, model: 'opus' })
  assert.equal(service.held('m')!.window, 1000, 'another model has its own limit at once')
  service.context('s', { used: 30, window: 1000, compactAt: 960, tools: [{ name: 'Read', tokens: 3 }] }, true)
  assert.deepEqual(service.held('s'), { used: 30, window: 1000, compactAt: 960, tools: [{ name: 'Read', tokens: 3 }] })
})

test('names are kept beside the report, and another limit is shown at once', async (ctx) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'bohu-context-'))
  ctx.after(() => fs.rm(dir, { recursive: true, force: true }))
  const service = new UsageService({ directory: dir, broadcast: () => {}, sessions: () => [], installed: () => [], produced: () => [], root: () => null })
  const lists = { skills: [{ name: 'a', tokens: 1 }] }
  service.context('s', { used: 10, window: 300, limit: 300, parts: { talk: 10 }, lists })
  assert.deepEqual(service.lists('s'), lists)
  assert.deepEqual(service.report().context.s, { used: 10, window: 300, limit: 300, parts: { talk: 10 } })
  service.context('s', { used: 10, window: 1000 })
  assert.equal(service.held('s')!.window, 1000); assert.deepEqual(service.lists('s'), lists); assert.equal(service.lists('t'), undefined)
  service.close()
})
test('the limits on offer are those the model has room for', async (ctx) => {
  assert.deepEqual(limitChoices('claude', { window: 1_000_000, full: 1_000_000 }), [200_000, 300_000, 500_000, 700_000, 1_000_000])
  assert.equal(limitChoices('claude', { window: 400_000 }).at(-1), 1_000_000, 'the CLI may work within less than the model holds')
  assert.deepEqual(limitChoices('claude', { window: 200_000, full: 200_000 }), [200_000])
  assert.deepEqual(limitChoices('codex', { window: 258_400 }), [100_000, 150_000, 200_000])
  assert.deepEqual(limitChoices('codex', { window: 150_000, full: 475_000 }, 150_000), [100_000, 150_000, 200_000, 300_000, 400_000])
  assert.deepEqual(limitChoices('codex', { window: 258_400, full: 258_400 }, 400_000), [100_000, 150_000, 200_000, 400_000], 'the one in use, chosen with another model')
  // Codex keeps its own limit when the chosen one is more than this model holds.
  const record = { used: 0, window: 0, detail: () => undefined } as unknown as Parameters<typeof codexContext>[0]
  assert.deepEqual(codexContext(record, 400_000, 1000, 258_400), { used: 1000, window: 258_400, full: 258_400, limit: 400_000 })
  assert.deepEqual(codexContext(record, 400_000, 1000, 475_000), { used: 1000, window: 400_000, full: 475_000, limit: 400_000, compactAt: 400_000 })
  // Claude Code tells what the model holds only at the end of a turn. It stays known until the model changes.
  const dir = await fs.mkdtemp(join(tmpdir(), 'bohu-context-'))
  const service = new UsageService({ directory: dir, broadcast: () => {}, sessions: () => [], installed: () => [], produced: () => [], root: () => null })
  ctx.after(async () => { service.close(); await fs.rm(dir, { recursive: true }) })
  service.context('s', { used: 1, window: 400, model: 'opus', full: 1000 }, true); service.context('s', { used: 2, window: 300, model: 'opus', limit: 300 }, true)
  assert.equal(service.held('s')!.full, 1000)
  service.context('s', { used: 2, window: 200, model: 'haiku' }, true); assert.equal(service.held('s')!.full, undefined)
})

test('what fills the context: measured results before guessed ones, since the last compaction', () => {
  const use = claudeContext({ totalTokens: 100, maxTokens: 1000, isAutoCompactEnabled: true, autoCompactThreshold: 900, categories: [
    { id: 'system_prompt', tokens: 10, kind: 'used' }, { id: 'mcp_tools', tokens: 5, kind: 'used' }, { id: 'something_new', tokens: 1, kind: 'used' }, { id: 'skills', tokens: 4, kind: 'used' }, { id: 'messages', tokens: 80, kind: 'used' }, { id: 'free_space', tokens: 900, kind: 'free' }],
    messageBreakdown: { toolCallTokens: 2, toolResultTokens: 18, toolCallsByType: [{ name: 'mcp__canvas_media__look', callTokens: 1, resultTokens: 4 }, { name: 'Read', callTokens: 1, resultTokens: 14 }] } })!
  assert.deepEqual(use, { used: 100, window: 1000, compactAt: 900, parts: { prompt: 10, mcp: 5, system: 1, skills: 4, talk: 60, results: 20 }, tools: [{ name: 'Read', tokens: 15 }, { name: 'look', tokens: 5 }], lists: {} })
  assert.equal(claudeContext({}), undefined, 'an older CLI tells nothing')
  const step = (title: string, tokens?: number) => ({ role: 'tool', title, tokens })
  assert.deepEqual(contextDetail(use, [step('读取文件')]), { parts: use.parts, tools: use.tools })
  assert.deepEqual(contextDetail(use, [step('读取文件', 500), { role: 'notice', compact: {} }, step('读取文件', 30), step('运行命令', 12), step('读取文件', 8)]),
    { parts: { prompt: 10, mcp: 5, system: 1, skills: 4, talk: 30, results: 50 }, tools: [{ name: '读取文件', tokens: 38 }, { name: '运行命令', tokens: 12 }] })
  assert.deepEqual(contextDetail({ used: 100, window: 200 }, [step('运行命令', 30)]).parts, { results: 30, rest: 70 })
  assert.deepEqual(contextDetail({ used: 100, window: 200 }, []), { parts: {}, tools: [] })
  assert.equal(contextDetail(use, [step('读取文件', 30), { role: 'notice', compact: { failed: 'x' } }]).parts.results, 30, 'a failed attempt changed nothing')
  assert.deepEqual(shareTokens(100, [1, 3]), [25, 75])
})

test('ranges follow the local calendar and every grouping adds up', () => {
  const now = new Date(2026, 11, 23, 0, 30).getTime()
  assert.deepEqual(rangeDays('today', now), ['2026-12-23'])
  assert.deepEqual([rangeDays('week', now)[0], rangeDays('month', now)[0], rangeDays('month', now).length], ['2026-12-17', '2026-12-01', 23])
  assert.deepEqual([rangeDays('days30', now).length, rangeDays('days60', now)[0], rangeDays('2026-12-20', now)], [30, '2026-10-25', ['2026-12-20']])
  assert.equal(dayOf(now), '2026-12-23')
  const row = (day: string, source: 'codex' | 'claude', model: string, project: string, session: string, n: number) => ({ day, source, model, project, session, title: session, input: n, cached: 0, output: 0 })
  const report = { context: {}, rows: [row('2026-12-23', 'codex', 'gpt', '/p/a', 'x', 5), row('2026-12-20', 'claude', 'opus', '/p/a', 'y', 7), row('2026-12-02', 'codex', 'gpt', '/q/a', 'z', 11), row('2026-11-30', 'codex', 'gpt', '/p/a', 'x', 1000)],
    made: [{ day: '2026-12-23', kind: 'video' as const, model: 'Seedance', project: '/p/a', session: 'x', title: 'x', count: 2 }] }
  assert.deepEqual(summarizeUsage(report, 'month', 'project', now).lines.map((l) => [l.name, l.tokens, l.made]), [['a', 12, 2], ['a', 11, 0]], 'folders of the same name stay apart')
  assert.deepEqual(summarizeUsage(report, '2026-12-20', 'project', now).lines.map((l) => [l.name, l.tokens]), [['a', 7]], 'one day by itself')
  for (const range of ['today', 'week', 'month'] as const) for (const group of ['project', 'model', 'session'] as const) {
    const s = summarizeUsage(report, range, group, now), expected = { today: 5, week: 12, month: 23 }[range]
    assert.equal(s.lines.reduce((n, l) => n + l.tokens, 0), expected)
    assert.equal(s.days.reduce((n, d) => n + d.codex + d.claude, 0), expected)
    assert.equal((s.bySource.codex ?? 0) + (s.bySource.claude ?? 0), expected)
    assert.equal(s.byKind.video, 2)
  }
})

test('numbers stay short', () => {
  assert.deepEqual([0, 9532, 12_345, 1_300_000, 24_010_000, 126_400_000].map((n) => tokenText(n)), ['0', '9,532', '1.2 万', '130 万', '2,401 万', '1.26 亿'])
  assert.deepEqual([9532, 12_345, 1_300_000].map((n) => tokenText(n, 'en')), ['9,532', '12.3K', '1.3M'])
})

test('only percentages and times of an account are kept, and an ended window no longer warns', () => {
  const codex = codexLimits({ limitId: 'codex', planType: 'plus', credits: { balance: '12' }, primary: { usedPercent: 88.4, windowDurationMins: 300, resetsAt: 2000 }, secondary: { usedPercent: 61, windowDurationMins: 10080, resetsAt: 9000 } })
  assert.deepEqual(codex.windows, [{ minutes: 300, left: 12, resetsAt: 2_000_000 }, { minutes: 10080, left: 39, resetsAt: 9_000_000 }])
  assert.doesNotMatch(JSON.stringify(codex), /plus|balance|limitId/)
  assert.equal(tightest([codex], 1_000_000)?.left, 12)
  assert.equal(tightest([codex], 3_000_000)?.left, 39)
  assert.equal(codexLimits(undefined).state, 'none')
  assert.deepEqual(claudeLimits({ five_hour: { utilization: 14, resets_at: '2026-12-23T01:30:00+00:00' }, seven_day: null }).windows, [{ minutes: 300, left: 86, resetsAt: Date.parse('2026-12-23T01:30:00Z') }])
  assert.equal(claudeLimits(null).state, 'none')
})

test('accounts are asked once a minute, news from a turn is merged and a failure keeps the last answer', async () => {
  let calls = 0, broken = false
  const seen: AccountUsage[][] = []
  const accounts = new Accounts(() => [{ provider: 'codex', available: true, executable: '/codex' }, { provider: 'claude', available: false }] as never, (a) => seen.push(a), async () => {
    calls++
    if (broken) throw Error('offline')
    return { provider: 'codex', state: 'ok', at: Date.now(), windows: [{ minutes: 300, left: 80, resetsAt: null }, { minutes: 10080, left: 50, resetsAt: null }] }
  })
  await Promise.all([accounts.read(), accounts.read()])
  await accounts.read()
  assert.equal(calls, 1)
  accounts.update({ provider: 'codex', state: 'ok', at: Date.now(), windows: [{ minutes: 300, left: 70, resetsAt: null }] })
  assert.deepEqual(accounts.all[0].windows.map((w) => w.left), [70, 50])
  broken = true
  const [after] = await accounts.read(true)
  assert.deepEqual([calls, after.state, after.windows.length], [2, 'failed', 2])
  assert.equal(seen.length, 3)
})

test('waiting for one account does not skip the other', async () => {
  const asked: string[] = []
  let answer!: () => void
  const accounts = new Accounts(() => ['codex', 'claude'].map((provider) => ({ provider, available: true, executable: '/x' })) as never, () => {}, async ({ provider }) => {
    asked.push(provider)
    if (provider === 'claude') await new Promise<void>((r) => { answer = r })
    return { provider, state: 'none', at: Date.now(), windows: [] }
  })
  const first = accounts.read(false, 'claude'), both = accounts.read()
  answer()
  await first
  assert.deepEqual([asked, (await both).map((a) => a.provider).sort()], [['claude', 'codex'], ['claude', 'codex']])
})

test('results made on the canvas and in conversations belong to their project', async (ctx) => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'bohu-usage-')), now = Date.now(), channels: string[] = []
  const session = { id: 's', title: '新标题', provider: 'codex', projectRoot: '/p/a', cwd: '/p/a/x' }
  const job = { kind: 'image' as const, model: 'nano-banana-2', at: now, cwd: '/p/a/x', session: 's' }
  const service = new UsageService({ directory, broadcast: (c) => { channels.push(c) }, sessions: () => [session] as never, installed: () => [], root: () => '/p/b', produced: () => [job, job, { ...job, cwd: '/p/b/图', session: 'none' }, { ...job, at: now - 90 * 86_400_000 }] })
  ctx.after(async () => { service.close(); await fs.rm(directory, { recursive: true }) })
  service.meter('t', { ...session, title: '旧标题' } as never).usage!({ models: { gpt: t(3, 1) } })
  const report = service.report()
  assert.deepEqual(report.made.map((m) => [m.model, m.project, m.title, m.count]), [['Nano Banana 2', '/p/a', '新标题', 2], ['Nano Banana 2', '/p/b', '在画布上生成', 1]])
  assert.deepEqual(report.rows.map((r) => [r.title, r.project, r.input]), [['新标题', '/p/a', 3]])
  await new Promise((r) => setTimeout(r, 1100))
  assert.deepEqual(channels, ['usage:changed'])
  const broken: ModelTokens = { gpt: { input: NaN, cached: 0, output: 0 } }
  assert.doesNotThrow(() => service.meter('u', session as never).usage!({ models: broken }))
})

test('no subscription, no sign-in and an API key are told apart', () => {
  // As the installed CLIs answered in each of these situations.
  assert.equal(codexAccess({ account: { type: 'chatgpt', planType: 'plus' }, requiresOpenaiAuth: true }), undefined)
  assert.equal(codexAccess({ account: null, requiresOpenaiAuth: true }), 'signedOut')
  assert.equal(codexAccess({ account: { type: 'apiKey' }, requiresOpenaiAuth: true }), 'api')
  assert.equal(codexAccess({ account: null, requiresOpenaiAuth: false }), 'api', 'a provider of its own')
  assert.equal(codexAccess(undefined), undefined, 'an older CLI is asked for its limits')
  assert.equal(claudeAccess({ tokenSource: 'none', apiProvider: 'firstParty' }), 'signedOut')
  assert.equal(claudeAccess({ tokenSource: 'none', apiKeySource: 'ANTHROPIC_API_KEY', apiProvider: 'firstParty' }), 'api')
  assert.equal(claudeAccess({ apiProvider: 'bedrock' }), 'api')
  assert.equal(claudeAccess({ email: 'a', subscriptionType: 'Claude Team', apiProvider: 'firstParty' }), 'none')
})

test('a hill passes through every day and never rises above or falls below its neighbours', () => {
  const days = [[0, 200], [10, 20], [20, 20], [30, 180], [40, 200], [50, 200], [60, 90]] as const
  const path = ridge(days), pieces = [...path.matchAll(/C([-\d.]+),([-\d.]+) ([-\d.]+),([-\d.]+) ([-\d.]+),([-\d.]+)/g)].map((m) => m.slice(1).map(Number))
  assert.ok(path.startsWith('M0,200C'))
  assert.deepEqual(pieces.map((p) => [p[4], p[5]]), days.slice(1).map((d) => [...d]))
  pieces.forEach(([, a, , b], i) => { const [low, high] = [days[i][1], days[i + 1][1]].sort((x, y) => x - y); for (const y of [a, b]) assert.ok(y >= low && y <= high, `${y} within ${low}–${high}`) })
  assert.equal(ridge([]), '')
  assert.match(band([[0, 1], [10, 2]], [[0, 5], [10, 5]]), /^M0,1C.*L10,5C.*0,5Z$/)
})

test('the lit part of the moon is as large as what is left', () => {
  // Half a disc, and half an ellipse added to it or taken from it.
  const lit = (share: number) => { const [, bulge, turn] = /A([\d.]+),50 0 0 (\d) 0,-50Z$/.exec(moon(share))!; return (50 + (turn === '0' ? 1 : -1) * Number(bulge)) / 100 }
  for (const share of [0, .09, .5, .63, 1]) assert.equal(lit(share), share)
})
