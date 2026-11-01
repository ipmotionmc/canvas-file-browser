import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { MediaCredentials } from './credentials'
import type { ImageInput, VideoInput, MediaReference } from './contracts'
import { MediaError } from './files'
import { R2ReferenceStore, type ReferenceStore } from './storage'

const NOVITA = 'https://api.novita.ai'
const PPIO = 'https://api.ppio.com/v3/gemini-image/v1beta1/models/gemini-3.1-flash-image:generateContent'
const taskSchema = z.object({ id:z.string().min(1).max(200) })
const taskStatusSchema = z.object({ status:z.enum(['queued','pending','running','processing','succeeded','failed','expired','cancelled']), content:z.object({video_url:z.string().url().optional()}).optional() })
const imageResponseSchema = z.object({ candidates:z.array(z.object({ content:z.object({ parts:z.array(z.object({ thought:z.boolean().optional(), inlineData:z.object({mimeType:z.string(),data:z.string().max(90_000_000)}).optional() })) }).optional() })).optional() })
const assetSchema = z.object({ Result:z.object({ Id:z.string().optional(), Status:z.enum(['Processing','Active','Failed']).optional() }).optional(), ResponseMetadata:z.object({Error:z.unknown().optional()}).optional() })
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve,ms))
export interface VideoPoll { state:'running' | 'succeeded' | 'failed'; url?:string }
export interface GenerationProvider {
  capabilities(): { image:boolean; video:boolean; references:boolean }
  image(input: ImageInput, refs: MediaReference[]): Promise<{data:Uint8Array;mime:string}>
  video(input: VideoInput, refs: MediaReference[], progress:(phase:string)=>void): Promise<string>
  poll(id: string): Promise<VideoPoll>
  download(url: string): Promise<Uint8Array>
}
/** Provider responses and presigned URLs never escape this host-side adapter. */
export class CloudMediaProvider implements GenerationProvider {
  private store?:ReferenceStore
  constructor(private credentials: MediaCredentials, private request: typeof fetch = fetch, store?:ReferenceStore) {this.store=store ?? (credentials.storage ? new R2ReferenceStore(credentials.storage) : undefined)}
  capabilities() { return {image:!!this.credentials.ppio, video:!!this.credentials.novita, references:!!this.credentials.novita && !!this.store} }
  private async json(url:string, key:string | undefined, body?:unknown, timeout=60000) {
    if (!key) throw new MediaError('生成服务未配置，请在客户端宿主配置凭据')
    let response:Response
    try { response = await this.request(url,{ method:body === undefined ? 'GET':'POST', headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'}, ...(body === undefined ? {} : {body:JSON.stringify(body)}), signal:AbortSignal.timeout(timeout) }) }
    catch { throw new MediaError('生成服务连接中断或超时；如果已经提交，请查询原任务，不要重复生成',true) }
    if (!response.ok) { await response.body?.cancel(); throw new MediaError(`生成服务返回 HTTP ${response.status}，未自动重试付费请求`,body !== undefined && response.status>=500) }
    try {
      const max=url === PPIO ? 96*1024*1024 : 1024*1024
      if (!response.body || Number(response.headers.get('content-length')) > max) throw new Error('oversize')
      const chunks:Uint8Array[]=[];let size=0
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {size+=chunk.length;if(size>max)throw new Error('oversize');chunks.push(chunk)}
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    } catch { throw new MediaError('生成服务返回了无效或过大的响应；请勿重复提交',body !== undefined) }
  }
  async image(input:ImageInput, refs:MediaReference[]) {
    const parts:unknown[] = [{text:'Generate an image based on the following description. Output only an image.\n\n' + this.referencePrompt(input.prompt,refs)}]
    for (const ref of refs) parts.push({inlineData:{mimeType:ref.mime,data:(await fs.readFile(ref.path)).toString('base64')}})
    const raw = await this.json(PPIO,this.credentials.ppio,{ contents:[{role:'user',parts}],generationConfig:{responseModalities:['IMAGE'],candidateCount:1,imageConfig:{aspectRatio:input.aspectRatio ?? '16:9',imageSize:input.imageSize ?? '1K'}} },420000)
    const parsed = imageResponseSchema.safeParse(raw)
    if (!parsed.success) throw new MediaError('生图响应格式无效')
    const image = parsed.data.candidates?.flatMap(c => c.content?.parts ?? []).find(p => !p.thought && p.inlineData)?.inlineData
    if (!image || !['image/png','image/jpeg','image/webp'].includes(image.mimeType)) throw new MediaError('服务未返回图片，可能触发内容限制')
    const data = Buffer.from(image.data,'base64')
    if (!data.length || data.length > 64*1024*1024) throw new MediaError('生成图片大小无效')
    return {data,mime:image.mimeType}
  }
  private referencePrompt(prompt:string, refs:MediaReference[]) {
    // Every user-visible path is mapped explicitly; the provider need not fetch local paths.
    const counts = {image:0, video:0, audio:0}
    const labels = {image:'Image',video:'Video',audio:'Audio'}
    const mapping = refs.map(r => `${r.relativePath} = ${labels[r.kind]} ${++counts[r.kind]}`).join('\n')
    return prompt + (mapping ? '\n\nAttached reference mapping (in attachment order):\n' + mapping : '')
  }
  private async register(url:string, ref:MediaReference) {
    const base = NOVITA + '/v3/synthetic/bytedance/ark?Version=2024-01-01&Action='
    const created = assetSchema.safeParse(await this.json(base+'CreateAsset',this.credentials.novita,{ URL:url,AssetType:{image:'Image',video:'Video',audio:'Audio'}[ref.kind],Name:'canvas-'+randomUUID() }))
    const id = created.success && !created.data.ResponseMetadata?.Error ? created.data.Result?.Id : undefined
    if (!id) throw new MediaError('参考素材登记失败')
    for (let count=0; count<90; count++) {
      const result = assetSchema.safeParse(await this.json(base+'GetAsset',this.credentials.novita,{Id:id}))
      if (!result.success || result.data.ResponseMetadata?.Error) throw new MediaError('参考素材状态无效')
      if (result.data.Result?.Status === 'Active') return 'asset://' + id
      if (result.data.Result?.Status === 'Failed') throw new MediaError('参考素材审核未通过')
      await pause(2000)
    }
    throw new MediaError('参考素材审核超时，尚未提交视频生成')
  }
  async video(input:VideoInput, refs:MediaReference[], progress:(phase:string)=>void) {
    const content:unknown[] = [{type:'text',text:this.referencePrompt(input.prompt,refs)}]
    if (refs.length && !this.store) throw new MediaError('参考模式需要配置素材上传服务')
    const staged:{cleanup():Promise<void>}[] = []
    try {
      for (const [index,ref] of refs.entries()) {
        progress(`上传并审核参考素材 ${index+1}/${refs.length}`)
        const stagedRef=await this.store!.stage(ref);staged.push(stagedRef)
        const asset = await this.register(stagedRef.url,ref)
        content.push({type:ref.kind+'_url',[ref.kind+'_url']:{url:asset},role:'reference_'+ref.kind})
      }
    } finally {
      // Active assets have ingested their files. Complete cleanup BEFORE the paid
      // submission, so slow storage cannot hold a newly acquired task ID in memory.
      await Promise.allSettled(staged.map(ref=>ref.cleanup()))
    }
    progress('正在提交 Seedance 2.0 视频任务')
    const result = taskSchema.safeParse(await this.json(NOVITA+'/v3/bytedance/contents/generations/tasks',this.credentials.novita,{model:'seedance-2.0',content,ratio:input.aspectRatio ?? '16:9',duration:input.durationSeconds,resolution:'720p',generate_audio:input.generateAudio ?? true,watermark:false}))
    if (!result.success) throw new MediaError('视频提交响应无效；请勿自动重复付费提交',true)
    return result.data.id
  }
  async poll(id:string):Promise<VideoPoll> {
    const parsed = taskStatusSchema.safeParse(await this.json(NOVITA+'/v3/bytedance/contents/generations/tasks/'+encodeURIComponent(id),this.credentials.novita))
    if (!parsed.success) throw new MediaError('视频任务状态响应无效')
    if (parsed.data.status === 'succeeded') {
      if (!parsed.data.content?.video_url) throw new MediaError('视频已完成但缺少下载地址')
      return {state:'succeeded',url:parsed.data.content.video_url}
    }
    return {state:['failed','expired','cancelled'].includes(parsed.data.status) ? 'failed':'running'}
  }
  async download(url:string) {
    // URL is returned by the fixed provider, never accepted from agent input.
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new MediaError('生成结果下载地址无效')
    const response = await this.request(url,{signal:AbortSignal.timeout(180000),redirect:'error'})
    if (!response.ok || Number(response.headers.get('content-length')) > 300*1024*1024 || !response.body) throw new MediaError('生成视频下载失败或过大')
    const chunks:Uint8Array[] = []; let size=0
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) { size+=chunk.length; if (size>300*1024*1024) throw new MediaError('生成视频超过 300 MB'); chunks.push(chunk) }
    const data=Buffer.concat(chunks)
    if (data.length<12 || data.subarray(4,8).toString()!=='ftyp') throw new MediaError('服务返回的文件不是有效的 MP4 视频')
    return data
  }
}
