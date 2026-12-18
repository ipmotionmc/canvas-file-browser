import { MediaError } from '../files'

function retryAfter(response?: Response) {
  const value = response?.headers.get('retry-after')?.trim()
  const delay = !value ? 0 : /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(delay) && delay > 0 ? delay : 0
}

// A rejected POST must never be retried with the same seed. Pace only later,
// independent submissions. GET polling has a separate retry policy.
export class SubmissionLimited extends MediaError {
  readonly delayMs: number
  constructor(response: Response) {
    const delayMs = retryAfter(response) || 30000
    super(`生成服务限流（HTTP 429），本次未重发。后续任务将在 ${Math.ceil(delayMs / 1000)} 秒后继续排队。`)
    this.delayMs = delayMs
  }
}

// Only a failed read may be replayed. Never infer retryability from the text
// of an upstream error (which may also contain a signed URL).
export class TransientReadError extends MediaError {
  readonly retryAfterMs: number
  constructor(message: string, response?: Response) {
    super(message)
    this.retryAfterMs = retryAfter(response)
  }
}

function transient(status: number) {
  return status === 408 || status === 429 || (status >= 500 && status <= 599)
}

class InvalidSize extends Error {}

async function readBounded(response: Response, max: number) {
  if (!response.body || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel().catch(() => {})
    throw new InvalidSize()
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length
    if (size > max) throw new InvalidSize()
    chunks.push(chunk)
  }
  // fetch may have decompressed a body whose length refers to the encoded bytes.
  const length = response.headers.get('content-length')
  if (length && !response.headers.has('content-encoding') && size < Number(length))
    throw new TransientReadError('响应内容不完整')
  return Buffer.concat(chunks)
}

function timeout(ms: number, signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([deadline, signal]) : deadline
}

export class Gateway {
  constructor(
    private origin: string,
    private key: string | undefined,
    private request: typeof fetch
  ) {}
  async json(
    path: string,
    body?: unknown,
    options: { timeout?: number; maxBytes?: number; submission?: boolean; signal?: AbortSignal } = {}
  ) {
    if (!this.key) throw new MediaError('生成服务未配置，请在客户端宿主配置凭据')
    const read = body === undefined && !options.submission
    const ms = options.timeout ?? 60000
    const signal = timeout(ms, options.signal)
    const interrupted = () => {
      const timedOut = signal.aborted && signal.reason?.name === 'TimeoutError'
      const reason = timedOut ? `等待生成服务响应超过 ${Math.ceil(ms / 1000)} 秒` : '生成服务响应中断'
      return new MediaError(
        reason + (options.submission ? '，未确认结果，未重复提交' : ''),
        options.submission
      )
    }
    let response: Response
    try {
      response = await this.request(this.origin + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: 'Bearer ' + this.key, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal,
      })
    } catch {
      if (read) throw new TransientReadError('查询任务时连接中断或超时')
      throw interrupted()
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      if (!read && response.status === 429) throw new SubmissionLimited(response)
      if (read && transient(response.status)) throw new TransientReadError('查询服务暂时不可用', response)
      throw new MediaError(
        '生成服务返回 HTTP ' + response.status + '，未自动重新提交',
        !!options.submission && (response.status >= 500 || response.status === 408)
      )
    }
    try {
      const bytes = await readBounded(response, options.maxBytes ?? 1024 * 1024)
      return JSON.parse(bytes.toString('utf8')) as unknown
    } catch (err) {
      if (read && !(err instanceof InvalidSize || err instanceof SyntaxError))
        throw new TransientReadError('读取任务状态时连接中断')
      // A POST may already have been accepted before the body stream timed
      // out. Preserve uncertainty instead of classifying a timeout as bad JSON.
      if (signal.aborted || !(err instanceof InvalidSize || err instanceof SyntaxError)) throw interrupted()
      throw new MediaError(
        err instanceof InvalidSize ? '生成服务响应为空或超过大小限制' : '生成服务响应格式无效',
        options.submission
      )
    }
  }
}

// Download with no gateway authorization header. Only poll results supply URLs.
export async function downloadVideo(url: string, request: typeof fetch, signal?: AbortSignal) {
  const parsed = URL.canParse(url) && new URL(url)
  if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password)
    throw new MediaError('视频下载地址无效')
  try {
    const response = await request(url, { signal: timeout(180000, signal), redirect: 'error' })
    if (!response.ok || response.status === 206) {
      await response.body?.cancel().catch(() => {})
      // A CDN may have expired the signed link or not yet published the file.
      if (transient(response.status) || [206, 401, 403, 404, 410].includes(response.status))
        throw new TransientReadError('视频下载地址暂不可用', response)
      throw new MediaError('视频下载失败，HTTP ' + response.status)
    }
    const data = await readBounded(response, 300 * 1024 * 1024)
    if (data.length < 12 || data.subarray(4, 8).toString() !== 'ftyp')
      throw new MediaError('视频文件格式无效')
    return data
  } catch (err) {
    if (err instanceof MediaError) throw err
    if (err instanceof InvalidSize) throw new MediaError('视频为空或超过 300 MB')
    throw new TransientReadError('视频下载中断或超时')
  }
}
