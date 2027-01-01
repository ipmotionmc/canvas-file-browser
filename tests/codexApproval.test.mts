import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodexApprovals } from '../src/main/agents/codexApproval.ts'
import type { AgentAnswer, AgentRequest } from '../src/core/agent.ts'

async function fixture(t: TestContext) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-approval-')))
  t.after(() => fs.rm(dir, { force: true, recursive: true }))
  const cwd = join(dir, 'project')
  await fs.mkdir(join(cwd, 'sub'), { recursive: true })
  const requests: Omit<AgentRequest, 'id'>[] = []
  const controller = new AbortController()
  const answers: AgentAnswer[] = []
  const start = () => new CodexApprovals(cwd, {
    async request(request) {
      requests.push(request)
      await new Promise(resolve => setTimeout(resolve, 5))
      return answers.shift() ?? { approved: true, allowForTurn: !!request.turnApproval }
    },
  }, controller.signal)
  const params = {
    cwd, command: '/bin/zsh -lc pwd', reason: 'check', turnId: 'turn', threadId: 'thread',
    kind: 'command', environmentId: 'local',
    availableDecisions: ['accept', { acceptWithExecpolicyAmendment: { execpolicy_amendment: ['pwd'] } }, 'cancel'],
  }
  return { cwd, requests, answers, start, controller, params }
}

test('explicit turn approval matches exact local requests, never a suggested prefix or the next run', async t => {
  const { cwd, requests, start, params } = await fixture(t)
  const run = start()
  assert.deepEqual(await Promise.all([1,2,3].map(i => run.decide('command', { ...params, itemId: String(i) }))),
    ['accept', 'accept', 'accept'])
  assert.equal(requests.length, 1)
  assert.equal(requests[0].turnApproval, 'command')
  assert.equal(requests[0].cancelOnDeny, true)
  for (const change of [{ command: params.command + ' -P' }, { reason: 'different' },
    { cwd: join(cwd, 'sub') }, { turnId: 'new' }, { threadId: 'other' }])
    await run.decide('command', { ...params, ...change })
  assert.equal(requests.length, 6)
  await start().decide('command', params)
  assert.equal(requests.length, 7)
})

test('once, deny and abort never grant repeat approval', async t => {
  const { requests, answers, start, params, controller } = await fixture(t)
  answers.push({ approved: true }, { approved: false })
  const run = start()
  assert.deepEqual(await Promise.all([run.decide('command', params), run.decide('command', params)]), ['accept', 'cancel'])
  assert.equal(await run.decide('command', params), 'accept')
  assert.equal(requests.length, 3)
  controller.abort()
  assert.equal(await run.decide('command', params), 'cancel')
})

test('extra access, network, remote execution and stdin are always separate decisions', async t => {
  const { start, requests, params, cwd } = await fixture(t)
  const run = start()
  await run.decide('command', params)
  for (const change of [{ cwd: join(cwd, '..') }, { additionalPermissions: { network: true } },
    { networkApprovalContext: { host: 'example.test' } }, { environmentId: 'remote' }, { grantRoot: cwd },
    { kind: 'stdin' }, { approvalId: 'subcommand' }]) {
    const count = requests.length
    await run.decide('command', { ...params, ...change })
    assert.equal(requests.length, count + 1)
    assert.equal(requests.at(-1)?.turnApproval, undefined)
  }
  assert.equal(await run.decide('command', { ...params, availableDecisions: ['decline'] }), 'decline')
})

test('native file approval requires known in-project paths including rename destinations', async t => {
  const { start, requests, cwd } = await fixture(t)
  const run = start()
  const file = { itemId: 'edit' }
  run.fileChange('edit', [{ path: 'notes.md', kind: { move_path: 'new.md' } }])
  assert.equal(await run.decide('files', file), 'acceptForSession')
  assert.match(requests[0].detail, /notes.md\nnew.md/)
  assert.equal(await run.decide('files', { ...file, grantRoot: cwd }), 'accept')
  assert.equal(await run.decide('files', { ...file, availableDecisions: ['accept', 'decline'] }), 'accept')
  run.fileChange('edit', [{ path: 'notes.md', kind: { move_path: '../private.md' } }])
  assert.equal(await run.decide('files', file), 'accept')
  await fs.symlink(join(cwd, '..'), join(cwd, 'link'), 'junction')
  run.fileChange('edit', [{ path: 'link/private.md' }])
  assert.equal(await run.decide('files', file), 'accept')
  run.fileChange('edit')
  assert.equal(await run.decide('files', file), 'accept')
  assert.ok(requests.slice(1).every(request => !request.turnApproval))
})

test('the user decides about more permissions, for this turn and never automatically', async t => {
  const { requests, answers, start, controller, cwd } = await fixture(t), run = start()
  const network = { enabled: true }, ask = { cwd, reason: '安装依赖', permissions: { network, fileSystem: null } }
  answers.push({ approved: true }, { approved: false })
  assert.deepEqual(await run.permissions(ask), { permissions: { network }, scope: 'turn' })
  assert.match(requests[0].detail, /安装依赖[\s\S]*network/)
  assert.deepEqual([requests[0].autoEligible, requests[0].turnApproval], [undefined, undefined])
  assert.deepEqual(await run.permissions(ask), { permissions: {}, scope: 'turn' })
  assert.deepEqual(await run.permissions({ cwd, permissions: null }), { permissions: {}, scope: 'turn' })
  assert.equal(requests.length, 2)
  controller.abort()
  assert.deepEqual(await run.permissions(ask), { permissions: {}, scope: 'turn' })
})
