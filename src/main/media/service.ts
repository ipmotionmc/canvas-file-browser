import { randomUUID, createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { z } from 'zod'
import { descriptions, schemas, imageSchema, videoSchema, statusSchema, type MediaJobView, type MediaToolBridge, type ImageInput, type VideoInput } from './contracts'
import { MediaError, outputTarget, referencesFor, validateReferences, within, writeExclusive } from './files'
import type { GenerationProvider } from './provider'

interface Job extends MediaJobView { sessionId:string; turnId:string; requestId:string; fingerprint:string; cwd:string; providerId?:string }
export interface MediaScope { sessionId:string; turnId:string; cwd:string }
export class MediaService {
  private jobs = new Map<string,Job>()
  private tasks = new Map<string,Promise<void>>()
  private admissions = new Map<string,{fingerprint:string;result:Promise<MediaJobView>}>()
  private listeners = new Map<string,Set<(job:MediaJobView)=>void>>()
  private writes = Promise.resolve()
  private closing = false
  constructor(private directory:string, private provider:GenerationProvider, private options:{pollMs?:number; protectedPaths?:string[]} = {}) {}
  async initialize() {
    await fs.mkdir(this.directory,{recursive:true,mode:0o700})
    let raw:string
    try { raw=await fs.readFile(join(this.directory,'jobs.json'),'utf8') } catch(error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error }
    // Refuse malformed durable state instead of silently losing paid job IDs.
    const rows:unknown = JSON.parse(raw)
    if (!Array.isArray(rows)) throw new MediaError('媒体任务记录损坏')
    for (const row of rows) {
      const parsed = z.object({jobId:z.string().uuid(),sessionId:z.string(),turnId:z.string(),requestId:z.string(),fingerprint:z.string(),cwd:z.string(),kind:z.enum(['image','video']),state:z.enum(['preparing','submitted','running','succeeded','failed','interrupted']),phase:z.string(),outputPath:z.string(),references:z.array(z.string()),createdAt:z.number(),updatedAt:z.number(),providerId:z.string().optional(),error:z.string().optional()}).strict().parse(row)
      const job:Job=parsed
      if (['preparing','submitted','running'].includes(job.state)) { job.state='interrupted';job.phase='客户端重启；有远端任务的可以继续查询，切勿重复提交' }
      this.jobs.set(job.jobId,job)
    }
    await this.persist()
  }
  bridge(scope:MediaScope, progress?:(job:MediaJobView)=>void):MediaToolBridge {
    if (progress) this.listeners.set(scope.sessionId,new Set([progress]))
    return {
      specs:Object.entries(schemas).map(([name,schema]) => ({type:'function' as const,name:name as keyof typeof schemas,description:descriptions[name as keyof typeof schemas],inputSchema:z.toJSONSchema(schema) as Record<string,unknown>})),
      call:async(name,input) => {
        try {
          let value:unknown
          if (name === 'media_capabilities') { schemas.media_capabilities.parse(input); value={...this.provider.capabilities(),models:{image:'nano-banana-2',video:'seedance-2.0'},imageSizes:['1K','2K','4K'],video:{durationSeconds:{min:5,max:15},resolution:'720p',modes:['text','reference'],maxImages:9,maxVideos:3,maxAudio:3},limits:{imageJobsPerTurn:4,videoJobsPerTurn:3,concurrentJobs:2},paths:'Relative to this session directory; quote paths containing spaces with backticks. Existing outputs are never overwritten.'} }
          else if (name === 'media_generate_image') value=await this.submit(scope,'image',imageSchema.parse(input))
          else if (name === 'media_generate_video') value=await this.submit(scope,'video',videoSchema.parse(input))
          else if (name === 'media_job_status') { const args=statusSchema.parse(input);value=await this.status(scope,args.jobId,args.waitSeconds ?? 0) }
          else throw new MediaError('未知媒体工具')
          return {success:true,text:JSON.stringify(value)}
        } catch(error) { return {success:false,text:JSON.stringify({error:error instanceof MediaError ? error.message : error instanceof z.ZodError ? '工具参数不符合约定，请检查字段、时长和输出路径' : '媒体工具处理失败，请检查宿主配置；未返回供应商原始错误'})} }
      },
    }
  }
  detach(sessionId:string) { this.listeners.delete(sessionId) }
  viewsForSession(sessionId:string,cwd:string) {return [...this.jobs.values()].filter(job=>job.sessionId===sessionId && job.cwd===cwd).map(job=>this.view(job))}
  private view(job:Job):MediaJobView { const {jobId,kind,state,phase,outputPath,references,createdAt,updatedAt,error}=job;return {jobId,kind,state,phase,outputPath,references,createdAt,updatedAt,...(error ? {error}: {})} }
  private async changed(job:Job) {
    job.updatedAt=Date.now();await this.persist()
    for (const listener of this.listeners.get(job.sessionId) ?? []) {
      try {listener(this.view(job))} catch { /* A disconnected UI must not change a paid job's outcome. */ }
    }
  }
  private persist() {
    const text=JSON.stringify([...this.jobs.values()],null,2)
    const next=this.writes.catch(() => {}).then(async() => {const tmp=join(this.directory,'jobs-'+randomUUID()+'.tmp');await fs.writeFile(tmp,text,{mode:0o600});await fs.rename(tmp,join(this.directory,'jobs.json'))})
    this.writes=next;return next
  }
  private submit(scope:MediaScope,kind:'image'|'video',input:ImageInput|VideoInput):Promise<MediaJobView> {
    const fingerprint=createHash('sha256').update(JSON.stringify({kind,input})).digest('hex')
    const key=JSON.stringify([scope.sessionId,scope.turnId,input.requestId])
    const existing=[...this.jobs.values()].find(j=>j.sessionId===scope.sessionId && j.turnId===scope.turnId && j.requestId===input.requestId)
    const pending=this.admissions.get(key)
    if ((existing && existing.fingerprint !== fingerprint) || (pending && pending.fingerprint !== fingerprint)) return Promise.reject(new MediaError('相同 requestId 不能用于不同的生成参数'))
    if (existing) return Promise.resolve(this.view(existing))
    if (pending) return pending.result
    const result=this.admit(scope,kind,input,fingerprint)
    this.admissions.set(key,{fingerprint,result})
    void result.finally(()=>this.admissions.delete(key)).catch(()=>{})
    return result
  }
  private async admit(scope:MediaScope,kind:'image'|'video',input:ImageInput|VideoInput,fingerprint:string) {
    if (this.closing) throw new MediaError('客户端正在关闭')
    const cwd=await fs.realpath(scope.cwd)
    if (cwd !== scope.cwd || this.options.protectedPaths?.some(path=>within(cwd,path)) || within(cwd,this.directory)) throw new MediaError('生成工作目录包含私密配置，请改用独立素材目录')
    const caps=this.provider.capabilities()
    if (!caps[kind]) throw new MediaError('对应的生成服务尚未配置')
    const refs=await referencesFor(cwd,input.prompt,input.references)
    validateReferences(kind,refs,'mode' in input ? input.mode : undefined)
    if (kind==='video' && refs.length && !caps.references) throw new MediaError('参考视频的素材上传服务尚未配置')
    const target=await outputTarget(cwd,input.outputPath,kind)
    const targetRelative=relative(cwd,target)
    // All admission decisions after filesystem awaits are synchronous with the reservation.
    if ([...this.jobs.values()].filter(j=>['preparing','submitted','running'].includes(j.state)).length >= 2) throw new MediaError('已有两个生成任务正在运行，请等待完成')
    if ([...this.jobs.values()].filter(j=>j.sessionId===scope.sessionId && j.turnId===scope.turnId && j.kind===kind).length >= (kind==='image'?4:3)) throw new MediaError('已达到本轮生成数量限制，请新发一条任务继续')
    const stem=(path:string)=>path.slice(0,-extname(path).length)
    if ([...this.jobs.values()].some(j=>j.cwd===cwd && (j.outputPath===targetRelative || (kind==='image' && j.kind==='image' && stem(j.outputPath)===stem(targetRelative))) && !['failed','interrupted'].includes(j.state))) throw new MediaError('输出文件名已被另一个任务占用')
    const now=Date.now(), job:Job={...scope,jobId:randomUUID(),kind,requestId:input.requestId,fingerprint,state:'preparing',phase:kind==='image'?'正在生成图片':'正在准备视频',outputPath:targetRelative,references:refs.map(r=>r.relativePath),createdAt:now,updatedAt:now}
    this.jobs.set(job.jobId,job)
    await this.changed(job) // Durable reservation precedes any billable request.
    const task=(async()=>{
      try {
        if (kind==='image') {
          const result=await this.provider.image(input as ImageInput,refs)
          const extension=result.mime==='image/jpeg'?'.jpg':result.mime==='image/webp'?'.webp':'.png'
          if (extname(job.outputPath).toLowerCase() !== extension) job.outputPath=job.outputPath.slice(0,-extname(job.outputPath).length)+extension
          const actual=await outputTarget(cwd,job.outputPath,'image')
          await writeExclusive(cwd,actual,result.data)
          job.state='succeeded';job.phase='图片已保存到工作目录';await this.changed(job)
        } else {
          job.providerId=await this.provider.video(input as VideoInput,refs,phase=>{ job.phase=phase;void this.changed(job).catch(()=>{}) })
          job.state='submitted';job.phase='视频已提交，等待生成';await this.changed(job)
          await this.poll(job)
        }
      } catch(error) {job.state=job.providerId || (error instanceof MediaError && error.uncertain)?'interrupted':'failed';job.error=error instanceof MediaError?error.message:'生成服务处理失败；不会自动重新提交';job.phase=job.providerId?'远端任务保留，可继续查询':job.state==='interrupted'?'提交结果未确认，请勿重复生成':'生成未完成';await this.changed(job)}
    })().finally(()=>this.tasks.delete(job.jobId))
    this.tasks.set(job.jobId,task)
    void task.catch(()=>{})
    return this.view(job)
  }
  private async poll(job:Job) {
    const started=Date.now()
    while (!this.closing && Date.now()-started<30*60*1000) {
      const result=await this.provider.poll(job.providerId!)
      if (result.state==='failed') { job.state='failed';job.phase='视频生成失败';job.error='供应商未完成该任务';await this.changed(job);return }
      if (result.state==='succeeded') {
        job.phase='正在下载视频';await this.changed(job)
        const data=await this.provider.download(result.url!)
        const target=await outputTarget(job.cwd,job.outputPath,'video')
        await writeExclusive(job.cwd,target,data)
        job.state='succeeded';job.phase='视频已保存到工作目录';job.error=undefined;await this.changed(job);return
      }
      if (job.state!=='running') {job.state='running';job.phase='Seedance 2.0 正在生成视频';job.error=undefined;await this.changed(job)}
      await new Promise(resolve=>setTimeout(resolve,this.options.pollMs ?? 5000))
    }
    job.state='interrupted';job.phase='暂时停止等待；远端任务保留，可继续查询';await this.changed(job)
  }
  private async status(scope:MediaScope,id:string,waitSeconds:number) {
    const job=this.jobs.get(id)
    if (!job || job.sessionId!==scope.sessionId || job.cwd!==scope.cwd) throw new MediaError('此会话没有该媒体任务')
    if (job.state==='interrupted' && job.providerId && !this.tasks.has(id)) {
      const task=this.poll(job).catch(async error=>{job.state='interrupted';job.error=error instanceof MediaError?error.message:'查询暂时失败';await this.changed(job)}).finally(()=>this.tasks.delete(id));this.tasks.set(id,task)
    }
    const task=this.tasks.get(id)
    if (task && waitSeconds) {
      let timer:NodeJS.Timeout | undefined
      try { await Promise.race([task,new Promise(resolve=>{timer=setTimeout(resolve,waitSeconds*1000)})]) } finally {clearTimeout(timer)}
    }
    return this.view(job)
  }
  async settle() { await Promise.allSettled([...this.tasks.values()]);await this.writes }
  async dispose() { this.closing=true;this.listeners.clear();await this.writes }
}
