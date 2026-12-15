import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

/** Private immutable media. No path, credentials or presigned URL crosses the API. */
export interface MediaObjects {
  put(key: string, bytes: Uint8Array): Promise<void>
  read(key: string, start: number, end: number, size: number, signal?: AbortSignal): Promise<Readable>
  close?(): void
}

export function objectKey(tenant: string, hash: string) {
  if (!/^sha256:[a-f0-9]{64}$/.test(hash)) throw Error('对象摘要无效')
  const account = createHash('sha256').update(tenant).digest('hex')
  return 'workspace/v1/' + account + '/' + hash.slice(7)
}

export function configuredObjects(env: NodeJS.ProcessEnv): MediaObjects | undefined {
  const Bucket = env.WORKSPACE_OBJECT_BUCKET
  if (!Bucket) return
  const endpoint = env.WORKSPACE_OBJECT_ENDPOINT || undefined
  const region = env.WORKSPACE_OBJECT_REGION || env.AWS_REGION || 'us-east-1'
  const accessKeyId = env.WORKSPACE_OBJECT_ACCESS_KEY_ID
  const secretAccessKey = env.WORKSPACE_OBJECT_SECRET_ACCESS_KEY
  if (!!accessKeyId !== !!secretAccessKey) throw Error('对象存储凭据不完整')
  const client = new S3Client({
    endpoint, region,
    forcePathStyle: env.WORKSPACE_OBJECT_PATH_STYLE === '1',
    credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
  })
  return {
    async put(Key, Body) {
      // Repeated uploads of identical content in the same tenant address the
      // same key. A failed metadata transaction never deletes a shared object.
      await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentLength: Body.byteLength }))
    },
    async read(Key, start, end, size, signal) {
      const partial = start !== 0 || end !== size - 1
      const result = await client.send(new GetObjectCommand({
        Bucket, Key, Range: partial ? `bytes=${start}-${end}` : undefined,
      }), { abortSignal: signal })
      const body = result.Body
      if (!(body instanceof Readable)) throw Error('对象读取失败')
      if (result.ContentLength !== end - start + 1 ||
          (partial && result.ContentRange !== `bytes ${start}-${end}/${size}`)) {
        body.destroy()
        throw Error('对象读取范围不一致')
      }
      return body
    },
    close: () => client.destroy(),
  }
}
