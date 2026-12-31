import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { WorkError } from './collect'

/** Where the service wants one file: a PUT to itself, or a form for the storage behind it. */
export interface Target { sha256: string; ext: string; url: string; type: string; fields?: Record<string, string> }

export async function sha256(file: string, signal: AbortSignal) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash, { signal })
  return hash.digest('hex')
}

/** Sends a file without reading it into memory. sent hears every piece that goes out. */
export async function send(target: Target, file: string, token: string, signal: AbortSignal, sent: (bytes: number) => void) {
  const { size } = await stat(file), url = new URL(target.url), boundary = 'bohu' + randomUUID().replaceAll('-', '')
  const head = target.fields ? Buffer.from(Object.entries(target.fields).map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('') +
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="file"\r\nContent-Type: ${target.type}\r\n\r\n`) : Buffer.alloc(0)
  const tail = Buffer.from(target.fields ? `\r\n--${boundary}--\r\n` : '')
  const hash = createHash('sha256')
  const req = (url.protocol === 'https:' ? https : http)(url, {
    method: target.fields ? 'POST' : 'PUT', signal,
    headers: { 'Content-Length': head.length + size + tail.length,
      // The account's token is for our service only. The form carries its own.
      ...(target.fields ? { 'Content-Type': 'multipart/form-data; boundary=' + boundary } : { 'Content-Type': 'application/octet-stream', Authorization: 'Bearer ' + token }) },
  })
  req.setTimeout(120_000, () => req.destroy(Error('timeout')))
  const answer = new Promise<{ status: number; text: string }>((done, fail) => {
    req.on('error', fail)
    req.on('response', res => {
      let text = ''
      res.setEncoding('utf8').on('data', part => { if (text.length < 4000) text += part }).on('end', () => done({ status: res.statusCode ?? 0, text })).on('error', fail)
    })
  })
  answer.catch(() => {})
  const count = new Transform({
    transform(chunk: Buffer, _, next) { hash.update(chunk); sent(chunk.length); next(null, chunk) },
    flush(next) { this.push(tail.length ? tail : null); next() },
  })
  if (head.length) req.write(head)
  try { await pipeline(createReadStream(file), count, req, { signal }) }
  catch (error) {
    signal.throwIfAborted()
    // Refused before the end: the answer says why.
    const early = await Promise.race([answer.catch(() => null), new Promise<null>(done => setTimeout(done, 1000, null))])
    if (!early) throw new WorkError('上传中断了，请检查网络后重试')
  }
  const { status, text } = await answer.catch(() => { signal.throwIfAborted(); throw new WorkError('上传中断了，请检查网络后重试') })
  if (hash.digest('hex') !== target.sha256) throw new WorkError('发布时文件还在变化，请等它写完再发布')
  // 614: the storage has it already, from a try whose answer got lost.
  if ((status < 200 || status > 299) && !(target.fields && status === 614)) {
    let message = ''
    try { message = JSON.parse(text).error?.message ?? '' } catch { /* Not ours. */ }
    throw new WorkError(message || `文件上传失败（${status}），请稍后重试`)
  }
}
