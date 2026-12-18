import { codexAccountLabel } from '../src/main/agents/codexAccount.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chooseCodex, findAgent } from '../src/main/agents/discovery.ts'

const install = (v: string, path: string) => ({
  provider: 'codex' as const,
  version: 'codex-cli ' + v,
  available: true,
  executable: path,
})
test('compare working Codex installations numerically and keep PATH on ties', () => {
  const cli = install('0.166.0', 'path')
  const app = install('0.177.4', 'bundled')
  assert.equal(chooseCodex(cli, app), app)
  assert.equal(chooseCodex(app, cli), app)
  assert.equal(chooseCodex(app, { ...app, executable: 'other' }), app)
  assert.equal(chooseCodex(install('0.99.12', 'legacy'), cli), cli)
  assert.equal(chooseCodex(cli, { ...app, available: false }), cli)
  assert.equal(chooseCodex({ ...cli, available: false }, app), app)
})

test(
  'an unusable CLI does not shadow a working installation',
  { skip: process.platform === 'win32' },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'cli-discovery-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const broken = join(dir, 'broken'),
      working = join(dir, 'working')
    await writeFile(broken, '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    await writeFile(working, '#!/bin/sh\necho codex-cli 0.177.4\n', { mode: 0o700 })
    const found = await findAgent('codex', [dir], [broken, working])
    assert.equal(found.available, true)
    assert.equal(found.executable, working)
  }
)

test('CLI account diagnostics only expose a masked login and plan label', () => {
  const label = codexAccountLabel({
    account: {
      type: 'chatgpt',
      email: 'alex@example.com',
      planType: 'prolite',
      workspaceName: 'private',
      extra: 'private',
    },
  })
  assert.equal(label, 'ChatGPT · al•••@example.com · prolite')
  assert.equal(
    codexAccountLabel({ account: { type: 'chatgpt', email: 'a@example.com' } }),
    'ChatGPT · •••@example.com'
  )
  assert.equal(codexAccountLabel({ account: { type: 'apiKey', key: 'private' } }), '使用 API Key')
  assert.match(codexAccountLabel({ account: null }), /未报告/)
  assert.match(codexAccountLabel({ error: 'private' }), /无法读取/)
})

test('a model retry follows the CLI catalog, skips hidden entries and never guesses', async () => {
  const { defaultCodexModel } = await import('../src/main/agents/codex.ts')
  const model = await defaultCodexModel({
    async call(method, params: any) {
      assert.equal(method, 'model/list')
      assert.equal(params.includeHidden, false)
      return params.cursor === 'next'
        ? {data:[{id:'display-id', model:'supported', isDefault:true}]}
        : {data:[{model:'other'}, {model:'hidden', hidden:true, isDefault:true}], nextCursor:'next'}
    },
  })
  assert.equal(model, 'supported')
  await assert.rejects(defaultCodexModel({call:async () => ({data:[],nextCursor:'loop'})}), /默认模型/)
})
