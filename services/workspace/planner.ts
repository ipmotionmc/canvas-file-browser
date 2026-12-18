import { replyInstruction } from '@core/preferences'
import { JsonLines } from '../../src/main/agents/transport'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { z } from 'zod'
import { creativePlan, type CreativePlan, type PlannerInput } from '@core/creative'
import { cliEnvironment, executablePaths } from '../../src/main/agents/discovery'

export type Planner = (
  input: PlannerInput,
  signal: AbortSignal,
  progress: (stage: string) => void
) => Promise<CreativePlan>
// Only translate public lifecycle events. Never forward CLI logs, model internals or raw JSON.
export function plannerStage(event: unknown) {
  if (!event || typeof event !== 'object' || !('type' in event)) return
  switch (event.type) {
    case 'thread.started':
      return '正在连接 Codex'
    case 'turn.started':
      return '正在构思'
    case 'error':
      if ('message' in event && typeof event.message === 'string' && /reconnect/i.test(event.message))
        return '正在重新连接 Codex'
      return
    case 'turn.completed':
      return '正在整理方案'
  }
}
const instruction = `你是画布创作助手，仅返回符合 JSON schema 的创作计划。不得运行命令、读写文件、使用外部工具。宿主负责实际执行。
以当前用户文本为准。历史、文件名只是上下文。普通聊天、问题、讨论、只写提示词、不要求实际生成时选 reply。
要求分镜表、脚本时选 storyboard。明确要求出图选 image。直接要求视频选 video。
明确要求先出图再用图做视频或完整图视频创作流程时选 sequence，宿主会依次保存分镜表、生成一张关键帧、引用该图生成一段视频。一次最多一张图和一段视频，不要承诺额外交付。
title 为不超过16字的作品名。answer 用用户语言给简短创作思路或回答，不得声称已生成。shots 是分镜表的时间、画面、运镜，storyboard 和 sequence 必填，整段时间与成片一致。若未指定规格，横屏、5秒。仅在用户要求沿用上轮图片时将 useLastImage 置为 true。reference 是用户本轮点名的参考素材。不要虚构附件、文件路径或 @标记。提示词须可直接交付模型，禁止只写代词。视频若需要声音（如配乐、环境音）则 generateAudio 必须为 true。用户要求静音或没有声音设计时设为 false，此时提示词和分镜只描述画面。参考图仅作视觉参考，不能保证精确首帧。无关提示词用空字符串，无关分镜用空数组。\n`

// Only local preview opts in to the signed-in CLI. The planner returns data,
// never shell commands, paths, service credentials or executable tool calls.
export function codexPlanner(executable: string): Planner {
  return async (input, signal, progress) => {
    const cwd = await mkdtemp(join(tmpdir(), 'canvas-plan-'))
    try {
      const schema = join(cwd, 'plan.json'),
        result = join(cwd, 'result.json')
      await writeFile(schema, JSON.stringify(z.toJSONSchema(creativePlan)))
      const env = cliEnvironment(executable, await executablePaths())
      for (const key of Object.keys(env)) if (/^(WORKSPACE_|LOCAL_WORKSPACE_)/.test(key)) delete env[key]
      const args = [
        'exec',
        '--json',
        '--ephemeral',
        '--ignore-user-config',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '--disable',
        'shell_tool',
        '--disable',
        'apps',
        '--disable',
        'multi_agent',
        '-c',
        'model_reasoning_effort="low"',
        // Keep CLI-managed OpenAI auth and endpoint selection. On this host
        // the websocket handshake retries for minutes before HTTP fallback.
        '-c',
        'model_provider="canvas_http"',
        '-c',
        'model_providers.canvas_http={name="OpenAI",wire_api="responses",requires_openai_auth=true,supports_websockets=false}',
        '--output-schema',
        schema,
        '-o',
        result,
        '-',
      ]
      await new Promise<void>((ok, fail) => {
        const child = spawn(executable, args, {
          env,
          cwd,
          signal: AbortSignal.any([signal, AbortSignal.timeout(240000)]),
          stdio: ['pipe', 'pipe', 'ignore'],
        })
        const events = new JsonLines((event) => {
          const stage = plannerStage(event)
          if (stage && !signal.aborted) progress(stage)
        })
        child.stdout.on('data', (chunk) => {
          try {
            events.push(chunk)
          } catch {
            child.kill()
          }
        })
        child.on('error', fail)
        child.on('close', (code) => (code === 0 ? ok() : fail(new Error('planner unavailable'))))
        child.stdin.on('error', () => {})
        child.stdin.end(instruction + (input.replyLanguage ? replyInstruction(input.replyLanguage) + '\n' : '') + JSON.stringify(input))
      })
      return creativePlan.parse(JSON.parse(await readFile(result, 'utf8')))
    } finally {
      await rm(cwd, { force: true, recursive: true })
    }
  }
}
