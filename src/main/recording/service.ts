import type { GenerationFact } from '@core/replay/generation'
import type { JournalSink } from './journal'
import { WorkingSet } from './workingSet'
import { projectDir, atomicFile } from '../projectStorage'
import { MAX_REPLAY_RESOURCE_BYTES, MAX_REPLAY_TOTAL_BYTES } from '@core/replay/limits'
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, extname, join, relative, resolve } from 'node:path'
import type { AgentSession } from '@core/agent'
import type { CanvasScene, RecordingStatus } from '@core/canvasScene'
import { createReplayState, OperationRecorder, recommendPresentation, parseReplay, verifyResources, nodePath, type FileChange, type ReplayResource, type ReplayBundle } from '@core/operations'
import { parseDirectoryLayout } from '@core/directoryLayout'
import { pathWithin } from '../pathWithin'

const OMIT = new Set(['node_modules', '.git', '.cache', '.next', 'dist', 'build', 'coverage', '.DS_Store'])
const TYPES: Record<string, string> = { '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.gif':'image/gif', '.mp4':'video/mp4', '.webm':'video/webm', '.mp3':'audio/mpeg', '.wav':'audio/wav' }
const TEXT = new Set(['.md','.txt','.csv','.tsv','.json','.js','.mjs','.cjs','.jsx','.ts','.mts','.cts','.tsx','.css','.html','.py','.sh','.yaml','.yml','.toml','.srt','.svg'])

interface FileState { stamp?: string; id: string; hash?: string; kind: 'file' | 'directory'; inode: string }

/** Native capture boundary. It observes files and sessions; it never runs agent tools. */
export class RecordingService {
  private recorder?: OperationRecorder
  private starting?: Promise<RecordingStatus>
  private stopping?: Promise<{ path: string; status: RecordingStatus }>
  private files = new Map<string, FileState>()
  private root = ''; private sessionId?: string
  private timer?: ReturnType<typeof setInterval>
  private queue = Promise.resolve()
  private state: RecordingStatus = { active: false, operations: 0, warnings: [] }
  private previousMessages = new Map<string, { text: string; revision: number; complete: boolean }>()
  private seenSessions = new Set<string>()
  private signatures = new Map<string,string>()
  private sceneSignature = ''; private cameraSignature = ''; private selection?: string | null
  private clockStarted = 0; private clockOffset = 0
  private toolObservations = new Map<string,{id:string;revision:number;status:string}>()
  private project?:string
  private working?: WorkingSet
  private jobs = new Map<string,string>()
  constructor(private outputDirectory: string,private currentRoot?:()=>string|null, private journal?:JournalSink) {}
  private async captureProject(root:string) {
    const selected=this.currentRoot?.()
    this.project=selected ? await fs.realpath(selected) : undefined
    if(this.project && !pathWithin(this.project,root)) throw Error('录制路径不属于当前项目')
  }
  status() { return { ...this.state, warnings: [...this.state.warnings], operations: this.recorder?.sequence ?? this.state.operations, messages: this.previousMessages.size } }
  start(root: string, sessionId?: string) {
    return this.begin(() => this.startNew(root, sessionId))
  }
  resume(root: string, source: unknown, sessionId?: string) {
    return this.begin(() => this.restore(root, source, sessionId))
  }
  private async begin(open: () => Promise<RecordingStatus>) {
    if (this.state.active || this.starting || this.stopping) throw new Error('已有录制进行中')
    this.starting = open()
    try { return await this.starting } finally { this.starting = undefined }
  }
  private async startNew(root: string, sessionId?: string) {
    this.root = await fs.realpath(root); this.sessionId = sessionId
    if(this.journal) this.working = new WorkingSet(this.root)
    this.jobs.clear()
    await this.captureProject(this.root)
    this.signatures.clear(); this.files.clear(); this.previousMessages.clear(); this.seenSessions.clear()
    this.toolObservations.clear(); this.queue=Promise.resolve(); this.clockStarted=performance.now();this.clockOffset=0
    this.sceneSignature = ''; this.cameraSignature = ''; this.selection = undefined
    this.state = { active: true, root: this.root, sessionId, operations: 0, warnings: [] }
    this.recorder = new OperationRecorder(createReplayState(basename(this.root)), {})
    this.files.set(this.root, { id: 'root', kind: 'directory', inode: '' })
    return this.startScanning()
  }
  /** Continue a saved observation log. Source OPs and resources remain unchanged. */
  private async restore(root:string, source:unknown, sessionId?:string) {
    if(this.state.active) throw new Error('请先结束当前录制')
    const bundle=parseReplay(source);await verifyResources(bundle.resources)
    const canonical=await fs.realpath(root)
    if(bundle.initial.nodes[bundle.initial.rootId].name!==basename(canonical)) {
      if (!this.currentRoot || await fs.realpath(this.currentRoot() ?? '.')!==canonical)
        throw new Error('回放与当前工作目录名称不匹配')
      bundle.initial.nodes[bundle.initial.rootId].name=basename(canonical)
    }
    await this.captureProject(canonical)
    if(this.timer)clearInterval(this.timer)
    this.jobs.clear()
    this.root=canonical;this.sessionId=sessionId;this.queue=Promise.resolve()
    this.signatures.clear();this.files.clear();this.previousMessages.clear();this.seenSessions.clear();this.toolObservations.clear()
    this.sceneSignature='';this.cameraSignature='';this.selection=undefined
    this.recorder=new OperationRecorder(bundle.initial,{...bundle.resources})
    for(const op of bundle.operations)this.recorder.append(op.type,op.data as never,op.actor,{at:op.at,context:op.context})
    const snapshot=this.recorder.snapshot()
    for(const node of Object.values(snapshot.nodes)) {
      if(node.deleted)continue
      const path=node.id===snapshot.rootId?canonical:join(canonical,nodePath(snapshot,node.id))
      const stat=await fs.lstat(path).catch(()=>null)
      this.files.set(path,{id:node.id,kind:node.kind,inode:stat?`${stat.dev}:${stat.ino}`:'',hash:node.versionIds.length?bundle.resources[snapshot.versions[node.versionIds.at(-1)!].resourceId].sha256:undefined})
    }
    for(const message of snapshot.messages)this.previousMessages.set(message.id,{text:message.text,revision:message.revision,complete:message.complete})
    for(const id of Object.keys(snapshot.sessions))this.seenSessions.add(id)
    for(const tool of snapshot.tools){const match=tool.id.match(/^(.*):resume-(\d+)$/);this.toolObservations.set(match?.[1]??tool.id,{id:tool.id,revision:match?Number(match[2]):0,status:tool.status})}
    this.clockOffset=bundle.sourceDuration;this.clockStarted=performance.now()
    this.state={active:true,root:canonical,sessionId,operations:bundle.operations.length,warnings:[]}
    this.append('chapter.marked',{title:'继续录制：恢复当前文件状态'},{kind:'system',id:'recorder-resume'})
    return this.startScanning()
  }
  private async startScanning() {
    // Queue observations arriving while the initial directory snapshot is read.
    this.queue = this.scan()
    try {
      await this.queue
      if(!this.journal) this.timer = setInterval(() => this.enqueue(() => this.scan()), 600)
      return this.status()
    } catch (error) {
      this.state.active = false
      throw error
    }
  }
  private enqueue(work: () => Promise<void> | void) {
    if (this.stopping) return
    this.queue = this.queue.then(async () => { if (this.state.active) await work() }).catch(error => {
      this.state.error = String(error); this.state.active = false; if (this.timer) clearInterval(this.timer)
    })
  }
  private append(...args: Parameters<OperationRecorder['append']>) {
    const [type,data,actor,options]=args
    const at = options?.at ?? this.clockOffset + performance.now() - this.clockStarted
    if (this.journal && (this.recorder!.sequence >= 48000 || at > 86400000)) throw Error('本段创作记录已满')
    const op = this.recorder!.append(type,data,actor,{...options,at})
    this.journal?.append(op,this.recorder!.resources)
  }
  private warn(text: string) { if (!this.state.warnings.includes(text)) this.state.warnings.push(text) }
  private async scan(retries = 2, pending?: Set<string>): Promise<void> {
    pending?.clear()
    const recorder = this.recorder!, prior = this.files, next = new Map<string, FileState>([[this.root, prior.get(this.root)!]])
    const changes: FileChange[] = [], allInodes = new Map([...prior].map(([path, item]) => [item.inode, { path, item }]))
    const visit = async (dir: string) => {
      const entries = this.working?.entries(dir) ?? await fs.readdir(dir, { withFileTypes: true })
      for (const entry of entries.sort((a,b) => a.name.localeCompare(b.name))) {
        if (entry.name.startsWith('.') || entry.name.toLowerCase().endsWith('.seed.json') || OMIT.has(entry.name)) continue
        const path = join(dir, entry.name)
        const stat = await fs.lstat(path).catch(error => {
          if (!this.working) throw error
          if (error.code !== 'ENOENT') this.warn('部分文件不可读')
          return null
        })
        if (!stat || stat.isSymbolicLink()) continue
        if (!stat.isDirectory() && !stat.isFile()) continue
        if (next.size >= 2000) throw new Error('录制目录超过 2000 项，请选择更小的创作目录')
        const inode = `${stat.dev}:${stat.ino}`
        const old = prior.get(path) ?? (!next.has(allInodes.get(inode)?.path ?? '') ? allInodes.get(inode)?.item : undefined)
        const id = old?.id ?? 'node-' + randomUUID(), parentId = next.get(dir)!.id
        const kind = stat.isDirectory() ? 'directory' : 'file'
        if (old && old.kind !== kind) throw new Error('录制中文件类型发生变化，请重新录制')
        const item: FileState = { id, kind, inode, hash: old?.hash }; next.set(path, item)
        const oldPath = [...prior].find(([, item]) => item.id === id)?.[0]
        if (oldPath && oldPath !== path) changes.push({ type:'node.moved', id, parentId, name:entry.name, expectedParentId:prior.get(resolve(oldPath, '..'))!.id, expectedName:basename(oldPath) })
        if (stat.isDirectory()) {
          if (!old) changes.push({ type:'directory.created', id, parentId, name:entry.name, rect:{ x:40, y:80 + next.size * 8, width:600, height:380 } })
          await visit(path); continue
        }
        const ext = extname(entry.name).toLowerCase(), mime = TYPES[ext] ?? (TEXT.has(ext) ? (ext === '.json' ? 'application/json' : 'text/plain') : null)
        if (!mime || stat.size > MAX_REPLAY_RESOURCE_BYTES || (this.working && TEXT.has(ext) && stat.size > 1024*1024)) { next.delete(path); this.warn(`未打包：${relative(this.root, path)}（格式或大小不支持）`); continue }
        if (!this.working && mime.startsWith('video/') && Date.now() - stat.mtimeMs < 1500) {
          pending?.add(path)
          if (old) next.set(path,old); else next.delete(path)
          continue
        }
        item.stamp = [inode,stat.size,stat.mtimeMs,stat.ctimeMs].join(':')
        if (old?.stamp === item.stamp) continue
        if (this.working && await fs.realpath(path) !== path) {next.delete(path);continue}
        const bytes = await fs.readFile(path), after = await fs.stat(path)
        // Do not record a partially read render output. The next observation retries it.
        if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs || after.ino !== stat.ino) {
          pending?.add(path)
          if (old) next.set(path,old); else next.delete(path)
          continue
        }
        const hash = createHash('sha256').update(bytes).digest('hex'); item.hash = hash
        if (old?.hash === hash) continue
        const resourceId = 'sha256:' + hash
        const resource: ReplayResource = { id:resourceId, sha256:hash, mime, size:bytes.length, encoding:mime.startsWith('image/') || mime.startsWith('video/') || mime.startsWith('audio/') ? 'base64' : 'utf8', data:'' }
        if (resource.encoding === 'utf8' && !Buffer.from(bytes.toString('utf8'),'utf8').equals(bytes)) resource.encoding = 'base64'
        resource.data = bytes.toString(resource.encoding === 'base64' ? 'base64' : 'utf8')
        // Skip incomplete binary output while a process still holds it open by checking
        // at successive scan boundaries; textual writes are observed immediately.
        if (!recorder.resources[resourceId]) {
          const total = Object.values(recorder.resources).reduce((sum, r) => sum + r.size, 0)
          if (this.working && (total+bytes.length>MAX_REPLAY_TOTAL_BYTES || Object.keys(recorder.resources).length>=490)) {
            this.warn('素材容量达到上限')
            if(old) next.set(path,old); else next.delete(path)
            continue
          }
          if (total + bytes.length > MAX_REPLAY_TOTAL_BYTES) throw new Error('录制资源超过 64 MB，请停止后缩小录制范围')
          recorder.resources[resourceId] = resource
        }
        const expectedVersionId = recorder.latestVersion(id)
        changes.push({ type:'file.written', id, parentId, name:entry.name, ...(!old ? { initialRect:{ x:40 + next.size % 4 * 220, y:90 + Math.floor(next.size / 4) * 150, width:200, height:130 } } : {}), expectedVersionId, versionId:'version-' + randomUUID(), resourceId })
      }
    }
    try { await visit(this.root) }
    catch (error) {
      // A rename can happen between readdir and lstat/readFile. Retry a whole
      // observation, rather than committing a partial tree or stopping capture.
      if (retries > 0 && (error as NodeJS.ErrnoException).code === 'ENOENT') return this.scan(retries - 1, pending)
      throw error
    }
    const nextIds = new Set([...next.values()].map(f => f.id))
    for (const [path, item] of prior) if (path !== this.root && !nextIds.has(item.id) && ![...prior].some(([p, ancestor]) => p !== path && p !== this.root && pathWithin(p,path) && !nextIds.has(ancestor.id))) changes.push({ type:'node.removed', id:item.id })
    if (changes.length) this.append('fs.committed', { transactionId:randomUUID(), changes }, { kind:'external', id:'filesystem' })
    this.files = next
  }
  observeFiles(paths:string[]) {
    if(!this.working || !paths.length)return
    this.enqueue(async()=>{
      let accepted=false
      for(const path of paths)if(this.working!.include(path))accepted=true
      if(accepted)await this.scan()
    })
  }
  observeGeneration(cwd:string, fact:GenerationFact, sessionId?:string){
    if(!this.state.active || !pathWithin(this.root,cwd) || (this.sessionId && this.sessionId!==sessionId))return
    const path=(value:string)=>relative(this.root,resolve(cwd,value)).replaceAll('\\','/')
    const observation:GenerationFact={...fact,outputPath:path(fact.outputPath)}
    if(observation.recipe)observation.recipe={...observation.recipe,references:observation.recipe.references.map(ref=>({...ref,path:path(ref.path)}))}
    this.enqueue(async()=>{
      const prior=this.jobs.get(fact.jobId)
      const signature=JSON.stringify([fact.state,fact.phase,fact.outputPath,fact.outputHash])
      if(prior===signature)return
      if(prior)delete observation.recipe
      if(this.working){
        if(!prior)for(const ref of observation.recipe?.references??[])this.working.include(resolve(this.root,ref.path))
        if(fact.state==='succeeded')this.working.include(resolve(this.root,observation.outputPath))
        if(!prior || fact.state==='succeeded')await this.scan()
      }
      this.append('generation.updated',observation,{kind:'system',id:'generation'})
      this.jobs.set(fact.jobId,signature)
    })
  }
  /** Drain the ordered queue into one transaction, including all referenced bytes. */
  async checkpoint() {
    await this.queue
    if (this.working?.overflow) this.warn('本段记录已达到 300 项上限')
    this.journal?.flush(!!this.state.error || !!this.state.warnings.length)
    if (this.state.error) throw Error(this.state.error)
  }
  observeSession(session: AgentSession) {
    if (!this.state.active || (this.sessionId && this.sessionId !== session.id) || (this.working ? !pathWithin(this.root,session.cwd) : session.cwd !== this.root)) return
    const snapshot = structuredClone(session)
    this.enqueue(async () => {
      if(!this.working)await this.scan()
      const actor = { kind:'agent' as const, id:snapshot.id }
      if (!this.seenSessions.has(snapshot.id)) {
        this.append('session.started', { session:{ id:snapshot.id, provider:snapshot.provider, title:snapshot.title, status:'idle', activity:snapshot.activity } }, actor)
        this.seenSessions.add(snapshot.id)
      }
      const status = ['failed','stopped'].includes(snapshot.status) ? 'failed' : snapshot.status === 'completed' ? 'completed' : 'running'
      const statusSig = JSON.stringify([status,snapshot.activity])
      const statusKey = 'session:' + snapshot.id
      if (this.signatures.get(statusKey) !== statusSig) { this.append('session.status.changed', { sessionId:snapshot.id, status, activity:snapshot.activity }, actor); this.signatures.set(statusKey,statusSig) }
      for (const m of snapshot.messages) {
        const references = (m.references ?? []).map(r => this.files.get(r.path)?.id).filter((id): id is string => !!id)
        const text = m.text.replaceAll(this.root + '/', '').replaceAll(this.root, '.')
        if (m.role === 'tool') {
          const sig = JSON.stringify([m.state,text])
          if (this.signatures.get(m.id) === sig) continue
          this.signatures.set(m.id,sig)
          const base=m.id.length<=140?m.id:'tool-'+createHash('sha256').update(m.id).digest('hex')
          let observation=this.toolObservations.get(base)??{id:base,revision:0,status:'running'}
          const status=m.state??'running'
          // A recovered result is a new observation attempt, not a mutation of
          // an already terminal tool execution in the immutable source log.
          if(observation.status!=='running' && observation.status!==status) {
            observation={id:base+':resume-'+(observation.revision+1),revision:observation.revision+1,status}
          } else observation={...observation,status}
          this.append('tool.updated', { tool:{ id:observation.id, sessionId:snapshot.id, title:(m.title??'工具')+(observation.revision?'（恢复）':''), detail:text.replaceAll('\0','').slice(0,10000), status, references } }, actor)
          this.toolObservations.set(base,observation);continue
        }
        if (m.role !== 'user' && m.role !== 'assistant') continue
        let old = this.previousMessages.get(m.id)
        if (!old) {
          this.append('message.created', { id:m.id, sessionId:snapshot.id, role:m.role, text, references }, actor)
          old = { text, revision:0, complete:false }; this.previousMessages.set(m.id, old)
        } else if (old.text !== text && !old.complete) {
          if (text.startsWith(old.text)) this.append('message.text.appended', { id:m.id, expectedRevision:old.revision, text:text.slice(old.text.length) }, actor)
          else this.append('message.text.replaced', { id:m.id, expectedRevision:old.revision, text }, actor)
          old.text = text; old.revision++
        }
        if (!old.complete && (m.role === 'user' || !['starting','running','waiting'].includes(snapshot.status))) {
          this.append('message.completed', { id:m.id, expectedRevision:old.revision }, actor); old.complete = true
        }
      }
    })
  }
  observeScene(scene: CanvasScene, viewerPath?: string | null) {
    if (!this.state.active || scene.root.path !== this.root) return
    this.enqueue(() => {
      const layouts: Record<string, ReturnType<typeof parseDirectoryLayout>> = {}
      for (const { entry, layout } of scene.directories) {
        const id = this.files.get(entry.path)?.id
        if (id) {
          if(!this.working) layouts[id] = parseDirectoryLayout(layout)
          else {
            const items=Object.fromEntries(Object.entries(layout.items).filter(([name])=>this.files.has(join(entry.path,name))))
            layouts[id] = parseDirectoryLayout({ format:layout.format, version:layout.version, canvas:layout.canvas, items })
          }
        }
      }
      const signature = JSON.stringify(layouts)
      if (signature !== this.sceneSignature && Object.keys(layouts).length) { this.append('canvas.layouts.changed', { layouts }, {kind:'user',id:'canvas'}); this.sceneSignature = signature }
      const baseline = this.recorder!.initial.nodes.root.rect
      const baseFit = Math.min(scene.viewport.width / baseline.width, scene.viewport.height / baseline.height)
      const liveFit = Math.min(scene.viewport.width / scene.frame.width, scene.viewport.height / scene.frame.height)
      const view = { ...scene.camera, zoom:scene.camera.zoom * liveFit / baseFit }
      const camera = JSON.stringify(view)
      if (camera !== this.cameraSignature) { this.append('canvas.camera.changed', view, {kind:'user',id:'canvas'}); this.cameraSignature = camera }
      const selection = scene.selected ? this.files.get(scene.selected.path)?.id ?? null : null
      if (selection !== this.selection) { this.append('canvas.selection.changed', { nodeId:selection }, {kind:'user',id:'canvas'}); this.selection = selection }
      const current = this.recorder!.viewer
      const nodeId = viewerPath ? this.files.get(viewerPath)?.id : null, versionId = nodeId ? this.recorder!.latestVersion(nodeId) : null
      if (nodeId && versionId && (current?.nodeId !== nodeId || current.versionId !== versionId)) this.append('viewer.opened', {nodeId,versionId}, {kind:'user',id:'canvas'})
      else if (!nodeId && current) this.append('viewer.closed', {}, {kind:'user',id:'canvas'})
    })
  }
  async flush() {
    if (this.starting) await this.starting
    if (this.stopping) await this.stopping
    else if (this.state.active || (this.state.error && !this.state.path)) await this.stop()
  }
  stop() {
    if (!this.stopping) this.stopping = this.finish().finally(() => { this.stopping = undefined })
    return this.stopping
  }
  private async finish() {
    if (this.starting) await this.starting
    if (this.timer) clearInterval(this.timer)
    await this.queue
    if (!this.recorder) throw new Error('还没有录制')
    if (this.state.active) {
      try {
        // The periodic scanner defers new renders. Stopping immediately after
        // export must not silently discard the project's final video.
        const pending = new Set<string>()
        const deadline = performance.now() + 3200
        await this.scan(2, pending)
        while (pending.size && performance.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 550))
          await this.scan(2, pending)
        }
        for (const path of pending) this.warn(`未打包最新版本：${relative(this.root, path)}（文件仍在写入）`)
      } catch(error) { this.state.error=String(error) }
    }
    this.state.active = false
    const description = this.previousMessages.size
      ? '本机 Agent 对话与文件画布的录制。工具仅回放记录，不会再次执行。'
      : '文件画布录制，未记录到对话消息。'
    const bundle = this.recorder.finish({ id:'recording-' + randomUUID(), title:basename(this.root), description },undefined,this.clockOffset+performance.now()-this.clockStarted)
    bundle.presentation.segments = recommendPresentation(bundle.operations, bundle.sourceDuration)
    let path:string
    try {
      const destination=this.project ? await projectDir(this.project,'changesets',true) : this.outputDirectory
      if(!this.project) await fs.mkdir(destination, { recursive:true,mode:0o700 })
      path = join(destination,bundle.id+'.canvas-replay.json')
      await atomicFile(path, JSON.stringify(bundle),true)
    }
    catch(error) { this.state.error=String(error); throw error }
    this.state.path = path
    return { status:this.status(), path }
  }
}
