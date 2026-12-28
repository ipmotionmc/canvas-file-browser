import { setTimeout as pause } from 'node:timers/promises'
import { MediaError } from './files'
import type { Channel, GenerationProvider } from './providers/contracts'
import { TransientReadError } from './providers/transport'

const retryLimit = 5

// Only expose read operations here. Each download retry first polls the
// original task for a fresh link. Signed URLs never leave this loop.
export async function fetchVideoResult(
  provider: Pick<GenerationProvider, 'poll' | 'download'>,
  id: string,
  channel: Channel,
  signal: AbortSignal,
  progress: (phase: string) => Promise<void>,
  pollMs = 5000
): Promise<{ data?: Uint8Array; lastFrameUrl?: string; reason?: string; detail?: string }> {
  const deadline = Date.now() + 30 * 60 * 1000
  let pollFailures = 0
  let downloadFailures = 0
  const wait = (ms: number) => pause(Math.min(deadline - Date.now(), ms), undefined, { signal })
  async function retry(error: unknown, operation: '查询' | '下载', failures: number) {
    signal.throwIfAborted()
    if (!(error instanceof TransientReadError)) throw error
    if (failures > retryLimit) throw new MediaError(operation + '多次中断，可稍后恢复原任务')
    const backoff = Math.min(60_000, pollMs * 2 ** (failures - 1) * (1 + Math.random() * .1))
    const delay = Math.max(error.retryAfterMs, backoff)
    await progress(operation + '暂时中断，等待重试（' + failures + '/' + retryLimit + '）')
    await wait(delay)
  }
  while (Date.now() < deadline) {
    signal.throwIfAborted()
    let result
    try {
      result = await provider.poll(id, channel, signal)
    } catch (error) {
      await retry(error, '查询', ++pollFailures)
      continue
    }
    signal.throwIfAborted()
    pollFailures = 0
    if (result.state === 'failed') return { reason: result.reason, detail: result.detail }
    if (result.state === 'running') {
      await progress('正在生成视频')
      await wait(pollMs)
      continue
    }
    if (!result.url) throw new MediaError('视频已完成但缺少下载地址')
    await progress('正在下载视频')
    signal.throwIfAborted()
    try {
      return { data: await provider.download(result.url, signal), lastFrameUrl: result.lastFrameUrl }
    } catch (error) {
      // A successful status check must not reset the download retry budget.
      await retry(error, '下载', ++downloadFailures)
    }
  }
  throw new MediaError('暂时停止等待，远端任务保留，可继续查询')
}
