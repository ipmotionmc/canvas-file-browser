import { promises as fs } from 'node:fs'

export interface MediaCredentials {
  ppio?: string; novita?: string
  storage?: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }
}
/** Host-only configuration. Never serialize this object into agent state or IPC. */
export async function readMediaCredentials(file?: string): Promise<MediaCredentials> {
  const values: Record<string, string> = {}
  if (file) {
    const content = await fs.readFile(file, 'utf8')
    const allowed = new Set(['GenPpioApiKey', 'GenNovitaApiKey', 'R2AccountId', 'R2AccessKeyId', 'R2SecretAccessKey', 'R2UploadsBucket'])
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^([A-Za-z0-9_]+)=(.*)$/)
      if (match && allowed.has(match[1])) values[match[1]] = match[2].trim().replace(/^(['"])(.*)\1$/, '$2')
    }
  }
  const accountId = process.env.CANVAS_MEDIA_R2_ACCOUNT_ID || values.R2AccountId
  const accessKeyId = process.env.CANVAS_MEDIA_R2_ACCESS_KEY_ID || values.R2AccessKeyId
  const secretAccessKey = process.env.CANVAS_MEDIA_R2_SECRET_ACCESS_KEY || values.R2SecretAccessKey
  const bucket = process.env.CANVAS_MEDIA_R2_BUCKET || values.R2UploadsBucket
  return {
    ppio: process.env.CANVAS_MEDIA_PPIO_KEY || values.GenPpioApiKey,
    novita: process.env.CANVAS_MEDIA_NOVITA_KEY || values.GenNovitaApiKey,
    storage: accountId && accessKeyId && secretAccessKey && bucket ? { accountId, accessKeyId, secretAccessKey, bucket } : undefined,
  }
}
