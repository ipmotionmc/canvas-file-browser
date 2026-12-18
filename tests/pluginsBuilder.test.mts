import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildPlugin, buildingPlugin, exampleManifest } from '../src/core/pluginBuilder.ts'
import { manifestSchema } from '../src/core/plugins.ts'
import { draftKey, useAgent } from '../src/renderer/src/agent/store.ts'
import type { AgentSendInput, AgentSession } from '../src/core/agent.ts'

test('the builder uses a valid manifest and a bounded skill with no privilege changes', () => {
  assert.deepEqual(manifestSchema.parse(exampleManifest), exampleManifest)
  assert.ok(buildPlugin.instructions.includes(JSON.stringify(exampleManifest)))
  assert.ok(buildPlugin.instructions.length < 16000)
  assert.match(buildPlugin.instructions, /\.canvas\/plugins/)
  assert.ok(!buildingPlugin({ title: buildPlugin.title, instructions: 'other' }))
})

test('build mode stays on the root session across turns and can be exited', async t => {
  const get = useAgent.getState
  const root = '/workspace'
  const session: AgentSession = {
    id: 'build', projectRoot: root, cwd: root, status: 'idle', provider: 'codex', title: '', activity: '',
    messages: [], changes: [], requests: [], createdAt: 0, updatedAt: 0,
  }
  const inputs: AgentSendInput[] = []
  Object.assign(globalThis, { window: { desktop: { agent: {
    create: async (_provider: string, cwd: string) => { assert.equal(cwd, root); return session },
    send: async (input: AgentSendInput) => { inputs.push(input); return session },
  } } } })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window')
    useAgent.setState(useAgent.getInitialState())
  })
  useAgent.setState({ projectRoot: root })
  get().setSkill(buildPlugin)
  get().draft('Add a note viewer')
  await get().send(root + '/sub')
  assert.equal(inputs.length, 0)
  await get().send(root)
  assert.equal(get().activeId, 'build')
  assert.deepEqual(inputs[0].skill, buildPlugin)
  assert.ok(buildingPlugin(get().drafts[draftKey(get())].skill))
  get().setSkill()
  get().draft('Explain this file')
  await get().send(root)
  assert.equal(inputs[1].skill, undefined)
})
