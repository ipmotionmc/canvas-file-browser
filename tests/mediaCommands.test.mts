import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withMediaCommands } from '../src/main/agents/mediaCommands.ts'
import { binary } from '../src/main/media/ffmpeg.ts'

test('custom FFmpeg audio stops at its own file limit and leaves later CLI commands intact', async (t) => {
  if (process.platform === 'win32' || !(await binary('ffmpeg').catch(() => null))) return t.skip()
  const cwd = await fs.mkdtemp(join(tmpdir(), 'audio-limit-'))
  t.after(() => fs.rm(cwd, { recursive: true, force: true }))
  let launcher = ''
  const previous = process.env.PATH
  await withMediaCommands(
    process.execPath,
    async (env) => {
      launcher = env.CANVAS_FFMPEG!
      const args = ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']
      // Finite input budget even if the guard breaks. A full render is 1.9 MB.
      const result = spawnSync('ffmpeg', [...args, '-t', '10', 'sound.wav'], { env, cwd, timeout: 5000 })
      assert.ok(result.signal === 'SIGXFSZ' || result.status !== 0)
      assert.notEqual(result.signal, 'SIGTERM')
      const size = (await fs.stat(join(cwd, 'sound.wav'))).size
      assert.ok(size > 0 && size <= 128 * 1024, String(size))
      execFileSync(launcher, [...args, '-t', '0.1', '正常 混音.wav'], { env, cwd })
      execFileSync(launcher, ['-v', 'error', '-i', '正常 混音.wav', '-f', 'null', '-'], { env, cwd })
      execFileSync(launcher, [...args, '-t', '1', '-fs', '300000', 'explicit.wav'], { env, cwd })
      assert.ok((await fs.stat(join(cwd, 'explicit.wav'))).size > 128 * 1024)
      assert.equal(process.env.PATH, previous)
    },
    128
  )
  await assert.rejects(fs.stat(launcher), { code: 'ENOENT' })
})

test('tool history describes media without embedding nested MCP audio or images', async () => {
  const { toolDetail } = await import('../src/main/agents/toolDetail.ts')
  const data = 'abcdef'.repeat(5000)
  const result = {
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          content: [
            { type: 'audio', data },
            { type: 'text', text: '2.0 s' },
          ],
        }),
      },
      { type: 'image', data },
    ],
  }
  assert.equal(toolDetail(result), '工具返回 1 张画面、1 段音频\n2.0 s')
  assert.equal(result.content[1].data, data)
  const other = { content: [{ type: 'text', text: '{ "content": incomplete' }] }
  assert.equal(toolDetail(other), JSON.stringify(other))
})
