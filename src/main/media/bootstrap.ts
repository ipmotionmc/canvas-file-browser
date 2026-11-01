import { promises as fs } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { z } from 'zod'
import { MediaService } from './service'
import { readMediaCredentials } from './credentials'
import { CloudMediaProvider } from './provider'

export async function createMediaService(userData:string) {
  let config:{credentialsFile?:string}={}
  try {config=z.object({credentialsFile:z.string().refine(isAbsolute).optional()}).strict().parse(JSON.parse(await fs.readFile(join(userData,'media-host.json'),'utf8')))}
  catch(error) {if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('媒体宿主配置无效，请检查 media-host.json')}
  const file=process.env.CANVAS_MEDIA_CREDENTIALS_FILE || config.credentialsFile
  const credentials=await readMediaCredentials(file)
  const service=new MediaService(join(userData,'media-jobs'),new CloudMediaProvider(credentials),{protectedPaths:file?[file]:[]})
  await service.initialize()
  return service
}
