import test from 'node:test'
import assert from 'node:assert/strict'
import type { AgentMessage } from '../src/core/agent.ts'
import { appToolStep, claudeStep, codexCommandStep, commandStep, describeStep, plainCommand, shortPath, stepActivity, stepCounts, stepRows, thoughtHeadline } from '../src/core/toolStep.ts'

const tool = (id: string, title: string, text: string, extra: Partial<AgentMessage> = {}): AgentMessage =>
  ({ id, role: 'tool', title, text, at: 1, state: 'completed', ...extra })

test('a shell command loses its shell and the cd in front of it', () => {
  assert.equal(plainCommand(`/bin/zsh -lc "cd 十三副甲 && cat '01-再上一阶.md'"`), `cat '01-再上一阶.md'`)
  assert.equal(plainCommand(`/bin/zsh -lc 'ls -la; echo "$CANVAS_FFMPEG"'`), `ls -la; echo "$CANVAS_FFMPEG"`)
  assert.equal(plainCommand(`bash -c 'echo '"'"'hi'"'"''`), `echo 'hi'`)
  assert.equal(plainCommand('magick a.png b.png'), 'magick a.png b.png')
})

test('commands that only read, list or search say so; anything else stays a command', () => {
  assert.deepEqual(commandStep(`/bin/zsh -lc "cd 十三副甲 && cat '01-再上一阶.md'"`), { kind: 'read', targets: ['01-再上一阶.md'], command: `cat '01-再上一阶.md'` })
  assert.deepEqual(commandStep(`sed -n '1,80p' a.md && head -20 b.md`).targets, ['a.md', 'b.md'])
  assert.deepEqual(commandStep('rg -n 赤鬃 十三副甲').targets, ['赤鬃', '十三副甲'])
  assert.equal(commandStep('ls -lh 美术定稿/角色').kind, 'list')
  assert.equal(commandStep('cat a.md | wc -l').kind, 'command')
  assert.equal(commandStep('find . -name x -delete').kind, 'command')
  assert.equal(commandStep(`/bin/zsh -lc 'magick a.png -crop 464x1152+0+0 +repage out.png'`).command, 'magick a.png -crop 464x1152+0+0 +repage out.png')
})

test('Codex reports which files a command reads, which beats reading the command', () => {
  const read = codexCommandStep(`/bin/zsh -lc "cat a.md b.md"`, [
    { type: 'read', command: 'cat a.md', name: 'a.md', path: '/p/a.md' },
    { type: 'read', command: 'cat b.md', name: 'b.md', path: '/p/b.md' },
  ], 0)
  assert.deepEqual(read, { kind: 'read', targets: ['/p/a.md', '/p/b.md'], command: 'cat a.md && cat b.md', exitCode: 0 })
  assert.deepEqual(codexCommandStep('x', [{ type: 'search', command: 'rg foo src', query: 'foo', path: '/p/src' }]).targets, ['foo', '/p/src'])
  assert.deepEqual(codexCommandStep('x', [{ type: 'listFiles', command: 'ls', path: '/p' }]).kind, 'list')
  const other = codexCommandStep(`/bin/zsh -lc "ffprobe v.mp4"`, [{ type: 'unknown', command: 'ffprobe v.mp4' }], 1)
  assert.deepEqual(other, { kind: 'command', command: 'ffprobe v.mp4', exitCode: 1 })
  assert.equal(codexCommandStep(`/bin/zsh -lc "cat a"`, undefined).command, 'cat a')
})

test('steps saved before agents reported them are read from their text', () => {
  const old = tool('1', '运行命令', `/bin/zsh -lc "cd 十三副甲 && cat '02-07-王杲父子.md'"\n# 十三副甲`)
  assert.deepEqual(describeStep(old), { kind: 'read', targets: ['02-07-王杲父子.md'], command: `cat '02-07-王杲父子.md'`, outputAt: old.text.indexOf('\n') + 1 })
  assert.deepEqual(describeStep(tool('2', '读取文件', '/p/a.md\n\nhello')), { kind: 'read', targets: ['/p/a.md'], outputAt: 8 })
  assert.deepEqual(describeStep(tool('3', '搜索网页', '{\n  "query": "抚顺关"\n}\n\nresults')), { kind: 'web', targets: ['抚顺关'] })
  assert.deepEqual(describeStep(tool('4', 'codex_apps / search_service.web_run', 'results')), { kind: 'web', targets: [] })
  assert.equal(describeStep(tool('5', 'Nano Banana 2 生图', '')), undefined)
  const reported = tool('6', '运行命令', 'x', { step: { kind: 'command', command: 'make' } })
  assert.equal(describeStep(reported), reported.step)
})

test('steps of one kind in a row read as one line, but a running or failed step stands alone', () => {
  const tools = [
    tool('a', '读取文件', '/p/1.md'), tool('b', '读取文件', '/p/2.md'), tool('c', '读取文件', '/p/3.md'),
    tool('d', '运行命令', 'magick x'), tool('e', '运行命令', 'magick y'),
    tool('f', '读取文件', '/p/4.md', { state: 'failed' }), tool('g', '读取文件', '/p/5.md', { state: 'running' }),
  ]
  const rows = stepRows(tools)
  assert.deepEqual(rows.map(r => r.messages.map(m => m.id).join('')), ['abc', 'd', 'e', 'f', 'g'])
  assert.deepEqual(rows[0].step?.targets, ['/p/1.md', '/p/2.md', '/p/3.md'])
  assert.deepEqual(stepCounts(tools), [['read', 5], ['command', 2]])
  assert.deepEqual(stepCounts([tool('x', 'Nano Banana 2 生图', ''), tool('y', 'Nano Banana 2 生图', '')]), [['Nano Banana 2 生图', 2]])
})

test('the running line names the step in the words a person uses', () => {
  assert.equal(stepActivity({ kind: 'read', targets: ['/p/十三副甲/01.md'] }, '/p'), '正在读取 十三副甲/01.md')
  assert.equal(stepActivity({ kind: 'read', targets: ['/p/a.md', '/p/b.md'] }, '/p'), '正在读取 a.md 等 2 个')
  assert.equal(stepActivity({ kind: 'command', command: 'magick a.png\nmore' }, '/p'), '正在运行 magick a.png')
  assert.equal(stepActivity({ kind: 'web', targets: [] }, '/p'), '正在搜索网页')
  assert.equal(stepActivity(undefined, '/p'), undefined)
  assert.equal(shortPath('/elsewhere/x.png', '/p'), 'x.png')
  assert.equal(shortPath('relative/x.png', '/p'), 'relative/x.png')
})

test('Claude and hosted tools describe themselves from their input', () => {
  assert.deepEqual(claudeStep('Read', { file_path: '/p/a.md' }), { kind: 'read', targets: ['/p/a.md'] })
  assert.deepEqual(claudeStep('Grep', { pattern: 'foo', path: 'src' }), { kind: 'search', targets: ['foo', 'src'] })
  assert.deepEqual(claudeStep('WebSearch', { query: 'q' }), { kind: 'web', targets: ['q'] })
  assert.equal(claudeStep('Bash', { command: 'cat a.md' })?.kind, 'read')
  assert.equal(claudeStep('TodoWrite', {}), undefined)
  assert.deepEqual(appToolStep('video_understanding.video_view', { path: '/p/v.mp4' }), { kind: 'video', targets: ['/p/v.mp4'] })
  assert.deepEqual(appToolStep('search_service.web_run', { search_query: [{ q: '古勒城' }] }), { kind: 'web', targets: ['古勒城'] })
  assert.equal(appToolStep('other.tool', {}), undefined)
})

test('a thinking summary shows as its heading', () => {
  assert.equal(thoughtHeadline('**Checking character colors**\n\nI will compare…'), 'Checking character colors')
  assert.equal(thoughtHeadline('**Checking char'), '**Checking char')
  assert.equal(thoughtHeadline('Plain first line\nsecond'), 'Plain first line')
})
