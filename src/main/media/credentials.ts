import { promises as fs } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { parseEnv } from 'node:util'
import { z } from 'zod'
import { channelSchema, type Channel } from './providers/contracts'
export interface MediaCredentials {
  service?: { url: string; token: string }
  imageProvider?: Channel
  videoProvider?: Channel
  ppio?: string
  novita?: string
  storage?: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }
}

// Never search the workspace or load these values into the process environment.
async function credentialsFile(userData: string) {
  const override = process.env.CANVAS_MEDIA_CREDENTIALS_FILE
  if (override) {
    if (!isAbsolute(override)) throw new Error('CANVAS_MEDIA_CREDENTIALS_FILE 必须是绝对路径')
    return override
  }
  const local = join(userData, '.env')
  try {
    await fs.access(local)
    return local
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('无法访问媒体配置 .env')
  }
  try {
    const config = await fs.readFile(join(userData, 'media-host.json'), 'utf8')
    return z
      .strictObject({ credentialsFile: z.string().refine(isAbsolute).optional() })
      .parse(JSON.parse(config)).credentialsFile
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new Error('媒体宿主配置无效，请检查 media-host.json')
  }
}

export async function loadMediaConfig(userData: string) {
  const file = await credentialsFile(userData)
  const real = file && (await fs.realpath(file))
  return {
    credentials: await readMediaCredentials(real),
    protectedPaths: file && real ? [...new Set([file, real])] : [],
  }
}

export async function readMediaCredentials(file?: string): Promise<MediaCredentials> {
  const values = file ? parseEnv(await fs.readFile(file, 'utf8')) : {}
  const get = (name: string, ...aliases: string[]) => {
    const key = 'CANVAS_MEDIA_' + name
    return process.env[key]?.trim() || [key, ...aliases].map((k) => values[k]?.trim()).find(Boolean)
  }
  function channel(name: string) {
    const parsed = channelSchema.optional().safeParse(get(name))
    if (!parsed.success) throw new Error('CANVAS_MEDIA_' + name + ' 仅支持 novita 或 ppio')
    return parsed.data
  }
  const url = get('SERVICE_URL'), token = get('SERVICE_TOKEN')
  if (!url !== !token) throw new Error('CANVAS_MEDIA_SERVICE_URL 和 CANVAS_MEDIA_SERVICE_TOKEN 需要同时填写')
  const accountId = get('R2_ACCOUNT_ID', 'R2AccountId', 'R2_ACCOUNT_ID')
  const accessKeyId = get('R2_ACCESS_KEY_ID', 'R2AccessKeyId', 'R2_ACCESS_KEY_ID')
  const secretAccessKey = get('R2_SECRET_ACCESS_KEY', 'R2SecretAccessKey', 'R2_SECRET_ACCESS_KEY')
  const bucket = get('R2_BUCKET', 'R2UploadsBucket', 'R2_UPLOADS_BUCKET')
  return {
    service: url && token ? { url, token } : undefined,
    imageProvider: channel('IMAGE_PROVIDER'),
    videoProvider: channel('VIDEO_PROVIDER'),
    ppio: get('PPIO_KEY', 'GenPpioApiKey', 'GEN_PPIO_API_KEY'),
    novita: get('NOVITA_KEY', 'GenNovitaApiKey', 'GEN_NOVITA_API_KEY'),
    storage:
      accountId && accessKeyId && secretAccessKey && bucket
        ? { accountId, accessKeyId, secretAccessKey, bucket }
        : undefined,
  }
}
