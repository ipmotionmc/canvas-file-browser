import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { binary } from '../src/main/media/ffmpeg.ts'
import { assemblySchema, buildTimeline } from '../src/main/media/assemblyPlan.ts'
import { assemble } from '../src/main/media/assembly.ts'
import { createMediaService } from '../src/main/media/bootstrap.ts'
import { AgentService } from '../src/main/agents/service.ts'
import { agentBusy } from '../src/core/agent.ts'
import { cutChoices, cutPrompt, looksLikeTimeline } from '../src/core/skills.ts'
import { officialSkills } from './officialSkills.mts'

const name = "源 片'，test.mp4"
const base = {
  clips: [{ path: name, durationSeconds: 0.5 }],
  outputPath: '预览/第一版.mp4',
  aspectRatio: '9:16' as const,
  checkOnly: true,
}
const ffmpeg = await binary('ffmpeg').catch(() => null)
const skip = !(ffmpeg && (await binary('ffprobe').catch(() => null)))
const signal = new AbortController().signal
const noop = () => {}
async function fixture(t: import('node:test').TestContext) {
  const dir = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'canvas-cut-')))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'work')
  await fs.mkdir(root)
  execFileSync(ffmpeg!, [
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:size=128x160:rate=24',
    '-t',
    '1',
    '-an',
    '-c:v',
    'libx264',
    join(root, name),
  ])
  return { dir, root }
}

test('local cut is opt-in, leaves table headers free, and never sends paths into the filter graph', () => {
  // The button beside a table and the skill start the same work.
  assert.equal(officialSkills.find((s) => s.id === 'cut')!.instructions, cutPrompt())
  assert.match(cutChoices('16:9', true), /16:9[^]*只检查/); assert.equal(cutChoices(), '')
  assert.match(cutPrompt('16:9', true), /只检查/)
  assert.doesNotMatch(cutPrompt('16:9', true), /checkOnly=false/)
  assert.match(cutPrompt(), /checkOnly=false/)
  assert(looksLikeTimeline(['画面', '时长']))
  assert(looksLikeTimeline(['镜头', '结束秒']))
  assert(!looksLikeTimeline(['作品', '评论']))
  const clips = Array.from({ length: 10 }, () => ({ path: name, durationSeconds: 0.13 }))
  const plan = assemblySchema.parse({ ...base, clips })
  const timeline = buildTimeline(plan, new Map([[name, { duration: 1, audio: false, video: true }]]))
  assert.equal(timeline.frames, 31)
  assert(!timeline.filter.includes(name))
  assert(!assemblySchema.safeParse({ ...base, clips: [{ ...base.clips[0], filter: 'bad' }] }).success)
  assert(!assemblySchema.safeParse({ ...base, clips: [] }).success)
  assert(!assemblySchema.safeParse({ ...base, outputPath: '剪辑.wav' }).success)
})

test(
  'preflight lists all faults, blocks symlink escape and does not create output folders',
  { skip },
  async (t) => {
    const { dir, root } = await fixture(t)
    await fs.symlink(dir, join(root, 'outside'))
    await assert.rejects(
      assemble(
        root,
        {
          ...base,
          clips: [
            { path: '不在.mp4', durationSeconds: 1 },
            { path: name, durationSeconds: 1.2 },
            { path: '缺失.mp4', durationSeconds: 1 },
          ],
          audio: [{ path: '无.wav', startSeconds: 5 }],
        },
        signal,
        noop
      ),
      /不在.*\n.*时长不足\n.*缺失.*\n.*音轨/
    )
    await assert.rejects(assemble(root, { ...base, outputPath: 'outside/escape.mp4' }, signal, noop), /超出/)
    await assert.rejects(
      assemble(
        root,
        { ...base, clips: [{ path: 'https://invalid.test/x.mp4', durationSeconds: 1 }] },
        signal,
        noop
      ),
      /相对路径/
    )
    const checked = await assemble(root, base, signal, noop)
    assert.equal(checked.checked, true)
    assert.equal(checked.outputPath, undefined)
    assert.deepEqual(await fs.readdir(root), [name, 'outside'].sort())
  }
)

test(
  'a real edit normalizes silent clips, mixes audio, validates frames and never overwrites',
  { skip },
  async (t) => {
    const { root } = await fixture(t)
    execFileSync(ffmpeg!, [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=f=440:d=1',
      join(root, '配音.wav'),
    ])
    const plan = {
      ...base,
      checkOnly: false,
      clips: [{ path: name, trimStart: 0.1, durationSeconds: 0.5 }, ...base.clips],
      audio: [{ path: '配音.wav', startSeconds: 0.15 }],
    }
    const result = await assemble(root, plan, signal, noop)
    assert.equal(result.durationSeconds, 1)
    const output = join(root, result.outputPath!)
    const data = await fs.readFile(output)
    assert(data.length > 1000)
    await assert.rejects(assemble(root, plan, signal, noop), /已存在/)
    assert.deepEqual(await fs.readFile(output), data)
    const cancel = new AbortController()
    await assert.rejects(
      assemble(root, { ...plan, outputPath: '预览/取消.mp4' }, cancel.signal, (text) => {
        if (text.includes('正在合成')) cancel.abort()
      })
    )
    assert.deepEqual(await fs.readdir(join(root, '预览')), ['第一版.mp4'])
  }
)

test(
  'desktop agent uses one result row per call, with file only after verified render',
  { skip },
  async (t) => {
    const { root, dir } = await fixture(t)
    const media = await createMediaService(join(dir, 'host'))
    const run = async (_exe, _s, _prompt, sink, _signal, _refs, bridge) => {
      assert(bridge.specs.some((spec) => spec.name === 'media_assemble'))
      assert.equal(JSON.parse((await bridge.call('media_capabilities', {})).text).assembly, true)
      for (const checkOnly of [true, false]) {
        const result = await bridge.call('media_assemble', { ...base, checkOnly })
        assert.equal(result.success, true, result.text)
        sink.tool('raw' + checkOnly, 'media_assemble', result.text, 'completed')
      }
    }
    const agent = new AgentService({
      directory: join(dir, 'host'),
      currentRoot: () => root,
      media,
      emit: noop,
      detect: async () => [{ provider: 'codex', available: true, executable: 'test' }],
      runners: { codex: run, claude: run },
    })
    await agent.initialize()
    t.after(() => agent.dispose())
    const session = await agent.create('codex', root)
    await agent.send({ sessionId: session.id, text: '剪辑', references: [] })
    for (let i = 0; i < 500 && agentBusy(session.status); i++) await new Promise((r) => setTimeout(r, 25))
    assert.equal(session.status, 'completed', session.error)
    const rows = session.messages.filter((m) => m.role === 'tool')
    assert.equal(rows.length, 2)
    assert.equal(rows[0].assemblyStep?.file, undefined)
    assert.equal(rows[1].assemblyStep?.file?.path, join(root, base.outputPath))
    assert.equal(session.changes.length, 1)
    assert.equal(media.projectJobs(root).length, 0)
  }
)
