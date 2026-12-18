import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  OperationRecorder,
  ReplayTimeline,
  createReplayState,
  presentationAt,
  presentationDuration,
  sourceAt,
  validateSegments,
  type ReplayTool,
} from '../src/core/operations.ts'
import { withConversationPacing } from '../website/src/player/conversationPacing.ts'
import { activityCues, buildTypingTracks, typingAt, typingCheckpoint } from '../website/src/player/typewriter.ts'

function fixture() {
  const actor = { kind: 'agent' as const, id: 'agent' }
  const log = new OperationRecorder(createReplayState(), {}, () => 0)
  const session = { id: 's', title: 'demo', provider: 'codex', status: 'idle' as const, activity: '' }
  log.append('session.started', { session }, actor, { at: 0 })
  log.append('session.status.changed', { sessionId: 's', status: 'running', activity: '正在处理' }, actor, {
    at: 0,
  })
  return {
    message(at: number) {
      log.append(
        'message.created',
        {
          id: 'm',
          sessionId: 's',
          role: 'assistant',
          text: '我会读取项目中的工程文件，然后修改脚本。',
          references: [],
        },
        actor,
        { at }
      )
    },
    tool(at: number, id: string, status: ReplayTool['status'], title = '运行命令') {
      log.append(
        'tool.updated',
        {
          tool: {
            id,
            sessionId: 's',
            title,
            status,
            detail: status === 'running' ? 'input' : 'result',
            references: [],
          },
        },
        actor,
        { at }
      )
    },
    finish() {
      return log.finish(
        { id: 'demo', title: 'demo', description: '' },
        [{ id: 'timeline', kind: 'action', from: 0, to: 5000, duration: 5000, label: '演示' }],
        5000
      )
    },
  }
}

test('a fast command is visible after typing, without leaking its failure or replacing original time', () => {
  const f = fixture()
  f.message(100)
  f.tool(120, 'a', 'running')
  f.tool(121, 'a', 'failed')
  const bundle = f.finish()
  const raw = JSON.stringify(bundle)
  const paced = withConversationPacing(bundle.operations, bundle.presentation.segments)
  validateSegments(paced, bundle.sourceDuration)
  const timeline = new ReplayTimeline(bundle)
  const start = presentationAt(paced, 120),
    finish = presentationAt(paced, 121)
  assert.ok(finish - start >= 700)
  const tracks = buildTypingTracks(bundle.operations, paced)
  assert.ok(tracks.get('m')!.at(-1)!.times.at(-1)! < start)
  const at = (time: number) => timeline.atSource(sourceAt(paced, time))
  assert.equal(at(start - 1).tools.length, 0)
  assert.equal(at(finish).tools[0].status, 'failed')
  const midway = (start + finish) / 2,
    running = at(midway)
  assert.equal(typingAt(running.messages, tracks, midway, typingCheckpoint(0, [])), undefined)
  assert.equal(running.tools[0].status, 'running')
  assert.equal(running.tools[0].detail, 'input')
  assert.equal(timeline.atSource(121).tools[0].detail, 'result')
  assert.deepEqual(withConversationPacing(bundle.operations, paced), paced)
  assert.equal(JSON.stringify(bundle), raw)
})

test('short typing gaps suppress only the generic activity caption, including on rewind', () => {
  const f = fixture()
  f.message(100)
  const { operations, presentation } = f.finish()
  const tracks = buildTypingTracks(operations, presentation.segments)
  const show = activityCues(operations, presentation.segments, tracks)
  const end = tracks.get('m')!.at(-1)!.times.at(-1)!
  assert.equal(show('s', end + 25), false)
  assert.equal(show('s', end + 500), true)
  assert.equal(show('s', end + 25), false)
  assert.equal(show('other-session', end + 25), true)
})

test('parallel calls share the hold and a progress update does not restart it', () => {
  const f = fixture()
  f.tool(0, 'a', 'running')
  f.tool(2, 'a', 'running')
  f.tool(4, 'b', 'running')
  f.tool(6, 'b', 'completed')
  f.tool(8, 'a', 'completed')
  const bundle = f.finish()
  const paced = withConversationPacing(bundle.operations, bundle.presentation.segments)
  const added = presentationDuration(paced) - bundle.sourceDuration
  assert.ok(added >= 300 && added < 500)
  const both = new ReplayTimeline(bundle).atSource(sourceAt(paced, 180))
  assert.deepEqual(
    both.tools.map((t) => t.status),
    ['running', 'running']
  )
  assert.deepEqual(withConversationPacing(bundle.operations, paced), paced)
})

test('no simulated tool starts, duplicate media polls or extra waits for long commands', () => {
  const f = fixture()
  f.tool(50, 'terminal-only', 'completed')
  f.tool(60, 'poll', 'running', 'mcp__canvas_media__media_job_status')
  f.tool(61, 'poll', 'completed', 'mcp__canvas_media__media_job_status')
  f.tool(80, 'long', 'running')
  f.tool(4330, 'long', 'completed')
  f.tool(4400, 'partial', 'running')
  const bundle = f.finish()
  assert.deepEqual(
    withConversationPacing(bundle.operations, bundle.presentation.segments),
    bundle.presentation.segments
  )
})
