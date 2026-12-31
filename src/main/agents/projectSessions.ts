import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { join, isAbsolute } from 'node:path'
import { z } from 'zod'
import { agentBusy, TOOL_IMAGE_NAME, type AgentSession } from '@core/agent'
import { jobActive, parseMediaJob } from '@core/media'
import { atomicFile, localPath, missing, portablePath, projectDir, readPrivate } from '../projectStorage'
import { pathWithin } from '../pathWithin'
import { AgentRepository } from './repository'

const str = z.string()
const timestamp = z.number().min(0).max(8_640_000_000_000_000)
const ref = z.object({ name: str, path: str, kind: z.enum(['file', 'dir']) })
const slot = z.object({
  jobId: str.optional(),
  state: z.enum([
    'queued',
    'waiting',
    'stopped',
    'blocked',
    'preparing',
    'submitted',
    'running',
    'succeeded',
    'failed',
    'interrupted',
  ]),
  error: str.optional(),
})
const message = z.object({
  id: str,
  at: timestamp,
  text: str,
  title: str.optional(),
  tokens: z.number().int().nonnegative().optional(),
  compact: z.object({ automatic: z.boolean().optional(), from: z.number().optional(), to: z.number().optional(), failed: str.optional() }).optional(),
  ask: z.object({ id: str, question: str, header: str.optional(), other: z.boolean().optional(), multiple: z.boolean().optional(),
    options: z.object({ label: str, description: str.optional(), recommended: z.boolean().optional() }).array().max(12).optional() }).array().max(10).optional(),
  answered: z.object({ title: str, skipped: z.boolean().optional(), purpose: z.literal('generation').optional(),
    questions: z.object({ question: str, header: str.optional(), answer: str.array().max(20) }).array().max(10) }).optional(),
  steering: z.boolean().optional(),
  role: z.enum(['user', 'assistant', 'tool', 'notice']),
  state: z.enum(['running', 'completed', 'failed']).optional(),
  references: ref.array().optional(),
  images: str.regex(TOOL_IMAGE_NAME).array().max(12).optional(),
  skill: z.object({ title: str, instructions: str, id: str.optional() }).optional(),
  replyLanguage: z.enum(['en', 'zh-CN', 'zh-TW']).optional(),
  context: z.object({ id: str, text: str, label: str.optional() }).array().max(5).optional(),
  /** The plugin decides itself whether it still knows one of these. */
  projectChange: z.object({ plugin: str, items: z.object({ id: str, text: str, tab: str.optional(), undone: z.literal(true).optional() }).array().max(500) }).optional(),
  browserStep: z
    .object({ kind: z.enum(['comments', 'works', 'download', 'research', 'open']), file: ref.optional() })
    .optional(),
  assemblyStep: z
    .object({
      file: ref.optional(),
      sequenceId: str.optional(),
      stopped: z.boolean().optional(),
      board: z
        .object({
          shots: z.array(
            z.object({ name: str, durationSeconds: z.number(), video: slot, image: slot.optional() })
          ),
          film: z.object({ phase: str, error: str.optional() }).optional(),
        })
        .optional(),
    })
    .optional(),
})
// Allowlist the portable fields. In particular a project cannot supply CLI
// thread handles, pending approvals, dispatch credentials or executable jobs.
export const portable = z.object({
  version: z.literal(1),
  origin: z.object({ session: z.uuid(), message: str, at: timestamp }).optional(),
  id: z.uuid(),
  cwd: str,
  provider: z.enum(['codex', 'claude']),
  title: str,
  titleSource: z.enum(['agent', 'user']).optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
  activity: str,
  error: str.optional(),
  status: z.enum(['idle', 'starting', 'running', 'waiting', 'completed', 'stopped', 'failed']),
  messages: message.array(),
  changesNote: str.optional(),
  changes: z.array(z.object({ name: str, path: str, kind: z.enum(['added', 'modified', 'deleted']) })),
})
const binding = z.object({
  root: str,
  file: z.uuid(),
  id: z.uuid(),
  cwd: str,
  provider: str,
  thread: str.optional(),
  tools: z.number().optional(),
  model: str.optional(),
  usedModel: str.optional(),
  effort: str.optional(),
  // Unsent drafts stay on this device. Never deserialize permission to run.
  queue: z.array(z.object({
    id: z.uuid(), text: str, references: ref.array(),
    skill: message.shape.skill, replyLanguage: message.shape.replyLanguage, context: message.shape.context,
  })).optional(),
  revision: str.optional(),
})
type Binding = z.infer<typeof binding>
const registry = z.object({ version: z.literal(1), roots: str.array(), bindings: binding.array() })
export function mapPaths(session: z.infer<typeof portable>, transform: (path: string) => string) {
  session.cwd = transform(session.cwd)
  for (const f of session.changes) f.path = transform(f.path)
  for (const m of session.messages) {
    for (const f of m.references ?? []) f.path = transform(f.path)
    for (const f of [m.browserStep?.file, m.assemblyStep?.file]) if (f) f.path = transform(f.path)
  }
  return session
}

export function restore(root: string, raw: unknown, local?: Binding): AgentSession {
  const data = mapPaths(portable.parse(raw), (path) => localPath(root, path))
  const session: AgentSession = { ...data, projectRoot: root, requests: [] }
  if (local && local.cwd === data.cwd && local.provider === data.provider) {
    session.providerSessionId = local.thread
    session.mediaToolsVersion = local.tools
    session.model = local.model
    session.usedModel = local.usedModel
    session.effort = local.effort
    if (local.queue?.length) session.queue = local.queue
  }
  if (agentBusy(session.status)) {
    session.status = 'stopped'
    session.activity = '上次任务已中断，可继续发送要求'
  }
  for (const m of session.messages) {
    if (m.role !== 'tool' || m.state !== 'running') continue
    const job = parseMediaJob(m.text)
    m.state = 'failed'
    if (job && jobActive(job))
      m.text = JSON.stringify({ ...job, state: 'interrupted', phase: '请在原客户端核对任务', resumable: false })
    else if (m.assemblyStep || m.browserStep) m.text = m.assemblyStep ? '上次合成已中断' : '上次采集已中断'
  }
  return session
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

export class ProjectSessions {
  private roots = new Set<string>()
  private bindings = new Map<string, Binding>()
  private revisions = new Map<string, string>()
  private originals = new Map<string, string>()
  private legacy: AgentSession[] = []
  private tail: Promise<unknown> = Promise.resolve()
  private index: string
  private previousIndex = ''
  warnings = new Set<string>()
  constructor(private directory: string) {
    this.index = join(directory, 'agent-projects.json')
  }

  private queue<T>(fn: () => Promise<T>) {
    const result = this.tail.then(fn, fn)
    this.tail = result
    return result
  }
  private async saveIndex() {
    const text = JSON.stringify({ version: 1, roots: [...this.roots], bindings: [...this.bindings.values()] })
    if (text === this.previousIndex) return
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 })
    await atomicFile(this.index, text)
    this.previousIndex = text
  }
  async load(current: string | null) {
    try {
      const raw = (await readPrivate(this.index)).toString()
      const index = registry.parse(JSON.parse(raw))
      this.previousIndex = raw
      for (const root of index.roots) if (isAbsolute(root)) this.roots.add(root)
      for (const item of index.bindings) this.bindings.set(item.id, item)
    } catch (e) {
      if (!missing(e)) throw Error('项目会话索引损坏，已保留原文件')
    }
    try {
      this.legacy = await new AgentRepository(join(this.directory, 'agent-sessions.json')).load()
    } catch (error) {
      this.warnings.add(String(error))
    }
    const sessions: AgentSession[] = []
    // Load known homes first so a copied project gets independent runtime IDs.
    for (const root of new Set([...this.roots, ...(current ? [current] : [])])) {
      try {
        sessions.push(...(await this.open(root)))
      } catch (e) {
        if (!missing(e) || root === current) this.warnings.add('无法读取项目会话：' + root)
      }
    }
    for (const s of this.legacy)
      if (!this.bindings.has(s.id) && !sessions.some((x) => x.id === s.id))
        sessions.push({ ...s, projectRoot: s.projectRoot ?? s.cwd })
    return sessions
  }

  open(root: string, options: { discoverOnly?: boolean } = {}) {
    return this.queue(async () => {
      const real = await fs.realpath(root)
      const sessions: AgentSession[] = []
      let names: string[] = []
      try {
        names = await fs.readdir(await projectDir(root, 'sessions'))
      } catch (e) {
        if (!missing(e)) throw e
      }
      const local = new Map([...this.bindings.values()].filter((b) => b.root === root).map((b) => [b.file, b]))
      for (const name of names) {
        if (!name.endsWith('.json')) continue
        try {
          const file = name.slice(0, -5)
          const prior = local.get(file)
          // Reopening a project can discover sessions created by another runner.
          // Never rebase an open session's optimistic write revision behind its back.
          if (options.discoverOnly && prior && this.revisions.has(prior.id)) continue
          const text = (await readPrivate(join(root, '.canvas', 'sessions', name))).toString()
          const revision = digest(text)
          const s = restore(real, JSON.parse(text), prior?.revision === revision ? prior : undefined)
          if (file !== s.id) throw Error('会话编号不匹配')
          s.projectRoot = root
          s.id = prior?.id ?? (this.bindings.has(file) ? randomUUID() : file)
          this.revisions.set(s.id, revision)
          this.bindings.set(s.id, this.bind(s, file))
          this.originals.set(s.id, real)
          sessions.push(s)
        } catch {
          this.warnings.add('跳过无法读取的会话：' + name)
        }
      }
      for (const old of options.discoverOnly ? [] : this.legacy) {
        if (
          this.bindings.has(old.id) ||
          !pathWithin(real, old.cwd) ||
          (old.projectRoot && old.projectRoot !== root)
        )
          continue
        const s = { ...old, projectRoot: root }
        try {
          await this.write(s)
        } catch {
          this.warnings.add('旧会话未迁移，已保留本机原件：' + s.title)
        }
        sessions.push(s)
      }
      if (sessions.length) {
        this.roots.add(root)
        await this.saveIndex()
      }
      return sessions
    })
  }

  private bind(s: AgentSession, file: string): Binding {
    return {
      root: s.projectRoot!,
      file,
      id: s.id,
      cwd: s.cwd,
      provider: s.provider,
      thread: s.providerSessionId,
      tools: s.mediaToolsVersion,
      model: s.model,
      usedModel: s.usedModel,
      effort: s.effort,
      queue: s.queue?.map(({ id, text, references, skill, replyLanguage, context }) => ({ id, text, references, skill, replyLanguage, context })),
      revision: this.revisions.get(s.id),
    }
  }
  private async write(s: AgentSession) {
    const root = s.projectRoot!
    const real = await fs.realpath(root)
    if ((this.originals.has(s.id) && this.originals.get(s.id) !== real) || !pathWithin(real, s.cwd))
      throw Error('项目目录已变化，请重新打开')
    const file = this.bindings.get(s.id)?.file ?? s.id
    const value = mapPaths(portable.parse({ ...s, id: file, version: 1 }), (path) => portablePath(real, path))
    const text = JSON.stringify(value)
    const hash = digest(text)
    if (Buffer.byteLength(text) > 32 * 1024 * 1024) throw Error('会话超过 32 MB，原记录已保留')
    const revision = this.revisions.get(s.id)
    if (hash !== revision) {
      const path = join(await projectDir(root, 'sessions', true), file + '.json')
      const lock = path + '.lock'
      const handle = await fs.open(lock, 'wx', 0o600)
      try {
        if (revision && digest((await readPrivate(path)).toString()) !== revision)
          throw Error('会话已被其他客户端修改，请重新打开项目')
        await atomicFile(path, text, !revision)
        this.revisions.set(s.id, hash)
      } finally {
        await handle.close()
        await fs.unlink(lock)
      }
    }
    const turn = value.messages
      .slice()
      .reverse()
      .find((m) => m.role === 'user' && !m.steering)
    if (turn && !agentBusy(value.status) && value.changes.length) {
      const summary = {
        version: 1,
        session: file,
        turn: turn.id,
        at: turn.at,
        cwd: value.cwd,
        changes: value.changes,
        note: value.changesNote,
      }
      const name = 'turn-' + digest(JSON.stringify([file, turn.id])) + '.json'
      const destination = join(await projectDir(root, 'changesets', true), name)
      await atomicFile(destination, JSON.stringify(summary), true).catch((error) => {
        if (error.code !== 'EEXIST') throw error
      })
    }
    this.roots.add(root)
    this.originals.set(s.id, real)
    this.bindings.set(s.id, this.bind(s, file))
  }
  save(sessions: AgentSession[]) {
    const copies = structuredClone(sessions)
    return this.queue(async () => {
      const errors: unknown[] = []
      for (const s of copies)
        try {
          await this.write(s)
        } catch (e) {
          errors.push(e)
        }
      await this.saveIndex()
      if (errors.length) throw errors[0]
    })
  }
  /** Forgets a session: its file in the project goes, and so does its entry in the index. */
  remove(id: string) {
    return this.queue(async () => {
      const local = this.bindings.get(id)
      if (local) await fs.rm(join(await projectDir(local.root, 'sessions'), local.file + '.json'), { force: true })
      this.legacy = this.legacy.filter(s => s.id !== id)
      this.bindings.delete(id); this.revisions.delete(id); this.originals.delete(id)
      await this.saveIndex()
    })
  }
  async location(id: string) {
    await this.flush()
    const local = this.bindings.get(id)
    if (!local) throw Error('会话尚未保存到项目')
    const file = join(await projectDir(local.root, 'sessions'), local.file + '.json')
    if (!(await fs.lstat(file)).isFile()) throw Error('会话文件不可用')
    return file
  }
  async flush() {
    await this.tail
  }
}
