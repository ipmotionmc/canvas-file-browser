import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import type { AgentSession, AgentSink } from '../src/core/agent.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { saveToolImage, toolImages } from '../src/main/agents/toolImages.ts'
import { claudeToolInput, claudeToolOutput, claudeToolTitle } from '../src/main/agents/claudeTools.ts'
import { workspaceImage } from '../src/renderer/src/agent/workspaceImage.ts'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

test('screenshots are found in Claude, MCP and Codex result shapes without following links', () => {
  assert.deepEqual(toolImages([{ type: 'text', text: 'ok' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'a' } }]), [{ data: 'a' }])
  const nested = { content: [{ type: 'image', data: 'b', mimeType: 'image/png' }] }
  assert.deepEqual(toolImages({ content: [{ type: 'text', text: JSON.stringify(nested) }] }), [{ data: 'b' }])
  assert.deepEqual(toolImages([{ type: 'input_image', image_url: 'data:image/png;base64,c' },
    { type: 'input_image', image_url: 'https://example.com/x.png' }, { type: 'image', source: { type: 'url', url: 'https://example.com' } }]), [{ data: 'c' }])
  assert.deepEqual(toolImages('plain'), [])
  assert.deepEqual(toolImages(null), [])
  assert.equal(toolImages(Array.from({ length: 40 }, () => ({ type: 'image', data: 'x' }))).length, 12)
})

test('Claude steps read like Codex steps and never print picture data', () => {
  assert.equal(claudeToolTitle('Bash'), '运行命令')
  assert.equal(claudeToolTitle('mcp__browser__take_screenshot'), 'browser / take_screenshot')
  assert.equal(claudeToolTitle('mcp__canvas_media__media_sequence'), 'mcp__canvas_media__media_sequence')
  assert.equal(claudeToolInput('Bash', { command: 'ls', description: 'x' }), 'ls')
  assert.equal(claudeToolInput('Edit', { file_path: 'a.md', old_string: 'x', new_string: 'y\nz' }), 'a.md\n-x\n+y\n+z')
  assert.equal(claudeToolOutput([{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }]), 'one\ntwo')
  const output = claudeToolOutput([{ type: 'image', source: { type: 'base64', data: png } }, { type: 'text', text: 'done' }])
  assert.equal(output, '工具返回 1 张画面\ndone')
})

test('only pictures inside the conversation directory become active', () => {
  const at = (target: string) => workspaceImage(target, '/p/work', 'x')?.path
  assert.equal(at('./shots/a%20b.png'), '/p/work/shots/a b.png')
  assert.equal(at('</p/work/a.png>'), '/p/work/a.png')
  assert.equal(at('file:///p/work/a.png'), '/p/work/a.png')
  for (const bad of ['https://example.com/a.png', 'data:image/png;base64,x', '/etc/a.png', '../a.png', 'x/%2e%2e/%2e%2e/a.png', 'notes.md', '/p/work-2/a.png'])
    assert.equal(at(bad), undefined, bad)
})

test('a tool picture is stored once beside the session, survives restart and is served only for the open project', async t => {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'bohu-shot-')))
  const work = join(root, 'work'), outside = join(root, 'capture.png')
  await fs.mkdir(work)
  await fs.writeFile(outside, Buffer.from(png, 'base64'))
  let current: string | null = work
  const run = async (_: string, _session: AgentSession, _prompt: string, sink: AgentSink) => {
    sink.tool('a', 'shot', '', 'running')
    sink.tool('a', 'shot', 'ok', 'completed', undefined, [{ data: png }, { data: png }, { data: Buffer.from('<svg onload="x"/>').toString('base64') }])
    sink.tool('b', 'view', '', 'completed', undefined, [{ path: outside }, { path: join(root, 'gone.png') }])
    sink.tool('c', 'bad', '', 'completed', undefined, [{ data: 'bm90IGFuIGltYWdl' }])
  }
  const start = async () => {
    const service = new AgentService({ currentRoot: () => current, directory: join(root, 'app'), emit: () => {},
      detect: async () => [{ provider: 'claude', executable: 'fake', available: true }], runners: { codex: run, claude: run } })
    await service.initialize()
    return service
  }
  let service = await start()
  t.after(async () => { await service.dispose(); await fs.rm(root, { recursive: true, force: true }) })
  const session = await service.create('claude', work)
  await service.send({ sessionId: session.id, text: 'go', references: [] })
  for (let i = 0; service.hasActiveRuns && i < 400; i++) await wait(5)
  assert.equal(session.status, 'completed')
  assert.deepEqual(session.changes, [])
  await service.dispose()
  service = await start()
  const tools = service.snapshot().sessions[0].messages.filter(m => m.role === 'tool')
  const [name] = tools[0].images!
  assert.match(name, /^[a-f0-9]{64}\.png$/)
  assert.deepEqual(tools.map(m => m.images), [[name], [name], undefined])
  assert.deepEqual(await fs.readdir(join(work, '.canvas', 'images')), [name])
  const file = await service.imageFile(session.id, name)
  assert.equal(file.type, 'image/png')
  assert.deepEqual(await fs.readFile(file.path), Buffer.from(png, 'base64'))
  await assert.rejects(async () => service.imageFile(session.id, '../sessions/' + session.id + '.json'), /编号无效/)
  current = null
  await assert.rejects(async () => service.imageFile(session.id, name), /所属的项目/)
  assert.equal(await saveToolImage(work, work, { path: work }), undefined)
})
