import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { TOOL_IMAGE_NAME, type AgentMessage, type AgentSession } from '@core/agent'
import { parseMediaJob } from '@core/media'
import { hashPattern } from '@core/seed'
import { localPath, missing, portablePath, projectDir } from '../projectStorage'
import { pathWithin } from '../pathWithin'
import { fileHash } from '../media/seeds'
import { mapPaths, portable, restore } from './projectSessions'

/**
 * A conversation as it leaves this computer: a finished stretch of messages and the files it mentions, each
 * named by content. Opening one always starts a branch, so two people never write to the same record.
 */
const asset = z.strictObject({
  /** Project-relative. A tool screenshot only has its content-addressed name. */
  path: z.string().min(1).max(1000),
  kind: z.enum(['file', 'screenshot']),
  hash: z.string().regex(hashPattern),
  bytes: z.number().int().nonnegative(),
})
export type SharedAsset = z.infer<typeof asset>
const shared = z.strictObject({
  format: z.literal('canvas-file-browser/shared-session'),
  version: z.literal(1),
  session: portable,
  assets: asset.array().max(5000),
  /** Mentioned in the conversation but not included, so the receiver can be told. */
  missing: z.string().array(),
})
export type SharedSession = z.infer<typeof shared>

/** Where shared conversations are kept. A cloud space implements the same five calls. */
export interface SessionSpace {
  /** Of these contents, the ones that still have to be uploaded. */
  lacking(hashes: string[]): Promise<string[]>
  putAsset(asset: SharedAsset, file: string): Promise<void>
  /** Stored once and never changed. Sharing again gives a new ID. */
  put(session: SharedSession): Promise<string>
  get(id: string): Promise<unknown>
  /** Save one content to a new local file. */
  getAsset(hash: string, file: string): Promise<void>
}

// Files that would change how an agent or a tool behaves must not arrive with someone else's conversation.
const unsafe = (path: string) => path.split('/').some((part) => part.startsWith('.')) || /^(claude|agents)(\.local)?\.md$/i.test(basename(path))

async function describe(root: string, path: string, kind: SharedAsset['kind'], file: string): Promise<SharedAsset | undefined> {
  try {
    const real = await fs.realpath(file)
    const stat = await fs.stat(real)
    if (pathWithin(root, real) && stat.isFile()) return { path, kind, hash: await fileHash(real), bytes: stat.size }
  } catch (error) { if (!missing(error)) throw error }
}

/** Every file the messages mention, relative to the project. Links in prose count only when the file exists. */
function mentioned(root: string, cwd: string, messages: AgentMessage[]) {
  const files = new Map<string, boolean>()
  const add = (path: string, required = true) => {
    if (pathWithin(root, path) && path !== root) files.set(portablePath(root, path), required || !!files.get(portablePath(root, path)))
  }
  for (const m of messages) {
    for (const ref of [...(m.references ?? []), m.browserStep?.file, m.assemblyStep?.file]) if (ref?.kind === 'file') add(ref.path)
    const job = m.role === 'tool' && parseMediaJob(m.text)
    if (job) for (const path of [...(job.state === 'succeeded' ? [job.outputPath] : []), ...(job.seedPath ? [job.seedPath] : []), ...job.references]) add(join(cwd, path))
    if (m.role !== 'assistant') continue
    for (const [, link] of m.text.matchAll(/\]\(<?([^)>\n]+?)>?\)/g)) {
      let path = link.replace(/^file:\/\//, '')
      try { path = decodeURIComponent(path) } catch { /* A literal percent sign. */ }
      if (!/^[a-z][a-z\d+.-]*:/i.test(path)) add(path.startsWith('/') ? path : join(cwd, path), false)
    }
  }
  return files
}

/** Tool output can quote anything on this computer, so it stays here. Titles, results and pictures are kept. */
function publicMessage(m: AgentMessage, roots: string[]): AgentMessage {
  // What was on the screen, and the way back in a project that the reader does not have.
  const { skill: _, context: __, projectChange: ___, ...rest } = m
  const keep = m.role !== 'tool' || parseMediaJob(m.text) || m.assemblyStep || m.browserStep
  return { ...rest, text: keep ? roots.reduce((text, root) => text.replaceAll(root + '/', ''), m.text) : '' }
}

/** @param until the last message to include, which is where a branch will continue. */
export async function shareSession(session: AgentSession, until?: string): Promise<SharedSession> {
  const root = await fs.realpath(session.projectRoot ?? session.cwd)
  const end = until ? session.messages.findIndex((m) => m.id === until) : session.messages.length - 1
  if (end < 0) throw Error('找不到要分享的消息')
  const messages = structuredClone(session.messages.slice(0, end + 1))
  const assets: SharedAsset[] = [], lost: string[] = []
  for (const [path, required] of mentioned(root, session.cwd, messages)) {
    const found = unsafe(path) ? undefined : await describe(root, path, 'file', join(root, path))
    if (found) assets.push(found)
    else if (required) lost.push(path)
  }
  for (const name of new Set(messages.flatMap((m) => m.images ?? []))) {
    const found = await describe(root, name, 'screenshot', join(root, '.canvas', 'images', name))
    if (found) assets.push(found)
  }
  const value = portable.parse({ ...structuredClone(session), version: 1, status: 'idle', activity: '', error: undefined, changes: [], changesNote: undefined,
    messages: messages.map((m) => publicMessage(m, [root, session.projectRoot ?? root])) })
  return { format: 'canvas-file-browser/shared-session', version: 1, session: mapPaths(value, (path) => portablePath(root, path)), assets, missing: lost }
}

export async function publish(session: AgentSession, space: SessionSpace, until?: string) {
  const value = await shareSession(session, until)
  const root = await fs.realpath(session.projectRoot ?? session.cwd)
  const wanted = new Set(await space.lacking([...new Set(value.assets.map((a) => a.hash))]))
  for (const item of value.assets) {
    // Several names can share one content.
    if (!wanted.delete(item.hash)) continue
    await space.putAsset(item, item.kind === 'file' ? join(root, item.path) : join(root, '.canvas', 'images', item.path))
  }
  return { id: await space.put(value), missing: value.missing }
}

async function place(root: string, item: SharedAsset, space: SessionSpace) {
  const target = item.kind === 'file' ? localPath(root, item.path) : join(await projectDir(root, 'images', true), item.path)
  // Check existing ancestors first: creating a folder must not follow a link out of the project.
  let existing = dirname(target)
  while (!(await fs.lstat(existing).catch(() => null))) existing = dirname(existing)
  if (!pathWithin(root, await fs.realpath(existing))) throw Error('素材目录超出项目范围')
  if (await fs.lstat(target).catch(() => null)) return (await describe(root, item.path, item.kind, target))?.hash === item.hash
  await fs.mkdir(dirname(target), { recursive: true })
  const temporary = join(dirname(target), '.shared-' + randomUUID() + '.tmp')
  try {
    await space.getAsset(item.hash, temporary)
    if ((await fileHash(temporary)) !== item.hash) throw Error('素材内容与分享时不一致：' + item.path)
    await fs.link(temporary, target)
  } finally { await fs.unlink(temporary).catch(() => {}) }
  return true
}

/**
 * Continue a shared conversation as a new one in this project. Existing files are never replaced: `kept` lists
 * those whose content differs from what the conversation was about. No task is submitted and no permission carries over.
 */
export async function branch(space: SessionSpace, id: string, project: string): Promise<{ session: AgentSession; kept: string[]; missing: string[] }> {
  const value = shared.parse(await space.get(id))
  const root = await fs.realpath(project)
  const last = value.session.messages.at(-1)
  if (!last) throw Error('分享的会话没有内容')
  // Refuse the whole branch before writing anything.
  for (const item of value.assets) {
    if (item.kind === 'screenshot' ? !TOOL_IMAGE_NAME.test(item.path) : unsafe(item.path)) throw Error('分享中包含不允许的文件：' + item.path)
    if (item.kind === 'file') localPath(root, item.path)
  }
  const session = restore(root, value.session)
  const kept: string[] = []
  for (const item of value.assets) if (!(await place(root, item, space))) kept.push(item.path)
  await fs.mkdir(session.cwd, { recursive: true })
  if (!pathWithin(root, await fs.realpath(session.cwd))) throw Error('会话目录超出项目范围')
  const now = Date.now()
  return {
    session: { ...session, projectRoot: project, id: randomUUID(), createdAt: now, updatedAt: now, status: 'idle', activity: '',
      origin: { session: value.session.id, message: last.id, at: now } },
    kept, missing: value.missing,
  }
}

/** A space inside an ordinary folder: a shared disk, a NAS or a synced directory. */
export class FolderSpace implements SessionSpace {
  constructor(private folder: string) {}
  private asset(hash: string) {
    if (!hashPattern.test(hash)) throw Error('素材编号无效')
    return join(this.folder, 'assets', hash.slice(7))
  }
  async lacking(hashes: string[]) {
    const found = await Promise.all(hashes.map((hash) => fs.access(this.asset(hash)).then(() => true, () => false)))
    return hashes.filter((_, i) => !found[i])
  }
  async putAsset(item: SharedAsset, file: string) {
    const target = this.asset(item.hash)
    await fs.mkdir(dirname(target), { recursive: true })
    const temporary = target + '.' + randomUUID() + '.tmp'
    try {
      await fs.copyFile(file, temporary)
      if ((await fileHash(temporary)) !== item.hash) throw Error('素材在分享过程中被修改：' + item.path)
      await fs.rename(temporary, target)
    } finally { await fs.unlink(temporary).catch(() => {}) }
  }
  async put(session: SharedSession) {
    const id = randomUUID()
    await fs.mkdir(join(this.folder, 'sessions'), { recursive: true })
    await fs.writeFile(join(this.folder, 'sessions', id + '.json'), JSON.stringify(session), { flag: 'wx' })
    return id
  }
  async get(id: string) { return JSON.parse(await fs.readFile(join(this.folder, 'sessions', z.uuid().parse(id) + '.json'), 'utf8')) as unknown }
  async getAsset(hash: string, file: string) { await fs.copyFile(this.asset(hash), file, fs.constants.COPYFILE_EXCL) }
}
