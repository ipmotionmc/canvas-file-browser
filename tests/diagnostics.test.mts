import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentSession } from '../src/core/agent.ts'
import { logActivity } from '../src/main/diagnostics/activity.ts'
import { LogStore } from '../src/main/diagnostics/logStore.ts'
import { redactor } from '../src/main/diagnostics/redact.ts'
import { zip } from '../src/main/diagnostics/zip.ts'

function folder(t: { after(run: () => void): void }) {
  const path = mkdtempSync(join(tmpdir(), 'bohu-logs-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

test('keys, addresses and the name of the user stay out of a log', () => {
  const clean = redactor('/Users/lin')
  assert.equal(clean("ENOENT: open '/Users/lin/作品/a.png'"), "ENOENT: open '~/作品/a.png'")
  assert.equal(clean('cfb://local/' + encodeURIComponent('/Users/lin/a.png')), 'cfb://local/~%2Fa.png')
  for (const secret of ['Authorization: Bearer abcdef123456', '{"apiKey":"q9w8e7r6t5"}', 'sk-proj-abcdefghijkl', 'https://x.cn/a?token=q9w8e7r6t5&b=1', 'password=q9w8e7r6t5', 'eyJhbGciOiJI.eyJzdWIiOiIx.c2ln', '{\\"secretKey\\":\\"q9w8e7r6t5\\"}', 'lin@example.com'])
    assert.doesNotMatch(clean(secret), /abcdef|q9w8|eyJ|lin@/, secret)
  assert.equal(clean('{"tokens":1234,"model":"gpt-6"}'), '{"tokens":1234,"model":"gpt-6"}')
  const windows = redactor('C:\\Users\\林')
  assert.equal(windows('C:\\Users\\林\\a.png'), '~\\a.png')
  assert.equal(windows(JSON.stringify({ path: 'C:\\Users\\林\\a.png' })), '{"path":"~\\\\a.png"}')
})

test('a log has a file for each day, folds what repeats, and starts a new part when one is full', async t => {
  let now = new Date(2026, 11, 30, 23, 59, 58)
  const directory = folder(t), log = new LogStore(directory, { now: () => now, part: 400 })
  log.write('info', 'app', 'start', { version: '0.1.11' })
  for (let n = 0; n < 500; n++) log.write('warn', 'main', 'the same trouble')
  log.write('error', 'main', 'broken\n  at here')
  await log.flush()
  const first = readFileSync(join(directory, '2026-12-30.log'), 'utf8')
  assert.match(first, /^23:59:58\.000 INFO  \[app\] start \{"version":"0\.1\.11"\}\n/)
  assert.equal(first.split('the same trouble').length, 2); assert.match(first, /又出现 499 次/); assert.match(first, /broken\n {6}at here/)
  now = new Date(2026, 11, 31, 0, 0, 1)
  for (let n = 0; n < 4; n++) { log.write('info', 'app', n + 'x'.repeat(200)); await log.flush() }
  assert.deepEqual(readdirSync(directory).sort(), ['2026-12-30.log', '2026-12-31.1.log', '2026-12-31.2.log', '2026-12-31.3.log', '2026-12-31.log'])
  // Opened again on the same day it goes on in the newest part.
  const files = (await log.files()).length, again = new LogStore(directory, { now: () => now })
  again.write('info', 'app', 'again'); again.flush(); await again.flush()
  assert.equal((await again.files()).length, files)
  assert.match(readFileSync((await again.files()).at(-1)!.path, 'utf8'), /again/)
})

test('old days go first, then whatever is over the limit, and nothing that is not a log', async t => {
  const directory = folder(t), put = (name: string, bytes: number) => writeFileSync(join(directory, name), 'x'.repeat(bytes))
  for (const name of ['2026-12-16.log', '2026-12-17.log', '2026-12-28.log', '2026-12-29.log', '2026-12-29.1.log', '2026-12-30.log', 'notes.txt', '2020-01-01.txt']) put(name, 100)
  await new LogStore(directory, { now: () => new Date(2026, 11, 30, 12) }).clean()
  assert.deepEqual(readdirSync(directory).sort(), ['2020-01-01.txt', '2026-12-17.log', '2026-12-28.log', '2026-12-29.1.log', '2026-12-29.log', '2026-12-30.log', 'notes.txt'])
  await new LogStore(directory, { now: () => new Date(2026, 11, 30, 12), bytes: 250 }).clean()
  assert.deepEqual(readdirSync(directory).sort(), ['2020-01-01.txt', '2026-12-29.1.log', '2026-12-30.log', 'notes.txt'])
})

test('a computer that was not used for weeks starts without its old logs', async t => {
  const directory = folder(t)
  writeFileSync(join(directory, '2026-11-01.log'), 'old')
  await new LogStore(directory, { now: () => new Date(2026, 11, 30) }).clean()
  assert.deepEqual(readdirSync(directory), [])
})

test('a folder that cannot be written disturbs nobody', async t => {
  const directory = folder(t), file = join(directory, 'file')
  writeFileSync(file, '')
  const log = new LogStore(join(file, 'logs'))
  log.write('error', 'main', 'lost'); await log.flush(); await log.clean(); log.write('error', 'main', 'lost'); log.flushSync()
  assert.deepEqual(await log.files(), [])
})

test('agents are logged by state, time and error, never by what was said', () => {
  const lines: unknown[][] = []
  let now = 1000
  const { session } = logActivity({ write: (...line) => { lines.push(line) } }, () => now)
  const talk = { id: 'abcdefgh-1', provider: 'codex', model: 'gpt-6', title: '秘密计划', status: 'running', messages: [{ text: '不能外传' }], error: undefined } as unknown as AgentSession
  session(talk); session(talk); now = 61000
  session({ ...talk, status: 'failed', error: 'status 413' })
  assert.deepEqual(lines, [
    ['info', 'agent', 'running', { session: 'abcdefgh', provider: 'codex', model: 'gpt-6', messages: 1 }],
    ['warn', 'agent', 'failed', { session: 'abcdefgh', provider: 'codex', model: 'gpt-6', messages: 1, seconds: 60, error: 'status 413' }],
  ])
})

test('the archive opens with ordinary tools', { skip: process.platform === 'win32' }, t => {
  const directory = folder(t), path = join(directory, 'a.zip')
  writeFileSync(path, zip([{ name: '说明.txt', data: Buffer.from('卡住了') }, { name: 'logs/2026-12-30.log', data: Buffer.from('line\n'.repeat(5000)) }, { name: 'empty', data: Buffer.alloc(0) }]))
  execFileSync('unzip', ['-tq', path])
  assert.equal(execFileSync('unzip', ['-p', path, 'logs/2026-12-30.log']).toString(), 'line\n'.repeat(5000))
  assert.ok(readFileSync(path).length < 1000)
})
