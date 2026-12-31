import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize } from 'node:path'
import { z } from 'zod'
import { matchesName } from '@core/plugins'
import type { ProjectItem, ProjectKind } from '@core/projects'
import type { Registry } from './host'
import { atomicFile } from './projectStorage'

const marker = z.object({ version: z.literal(1), plugin: z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/), kind: z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/), file: z.string().min(1).max(500) })
export interface ProjectMark { plugin: string; kind: string; file: string }
export const markFile = (dir: string) => join(dir, '.bohu', 'project.json')

/** What a folder says about itself: which plugin shows it, and its main file. Anything that is not right counts as an ordinary folder. */
export async function mark(dir: string): Promise<ProjectMark | undefined> {
  const text = await fs.readFile(markFile(dir), 'utf8').catch(() => '')
  if (!text) return
  try {
    const { plugin, kind, file } = marker.parse(JSON.parse(text)), path = normalize(file)
    // The file may not be there yet, but it is never somewhere else.
    if (isAbsolute(file) || /^\.\.(?:[/\\]|$)/.test(path) || path === '.' || /[\\\0]/.test(file)) return
    return { plugin, kind, file: path }
  } catch { return }
}

const saved = z.object({
  version: z.literal(1),
  /** The latest first. Only what the user opened or made here, never what lies around on the disk. */
  projects: z.object({ path: z.string(), openedAt: z.number() }).array(),
  /** Where the last new project went. */
  place: z.string().optional(),
})
const MOST = 200
const named = (name: string) => name.normalize().replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80)

/** The projects of this computer. A folder stays where it is, this only remembers it. */
export class ProjectList {
  private state: z.infer<typeof saved> = { version: 1, projects: [] }
  private marks = new Map<string, ProjectMark>()
  private file: string
  private tail: Promise<unknown> = Promise.resolve()
  private first = false
  constructor(userData: string, private options: {
    /** What a new project can be, besides a folder with a canvas. */
    kinds(): ProjectKind[]
    documents: string
    changed(): void
  }) { this.file = join(userData, 'projects.json') }

  async start() {
    try { this.state = saved.parse(JSON.parse(await fs.readFile(this.file, 'utf8'))) }
    catch (error) { this.first = true; if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('The list of projects could not be read', error) }
    await Promise.all(this.state.projects.map(({ path }) => this.look(path)))
  }
  private save() {
    const run = this.tail.then(() => atomicFile(this.file, JSON.stringify(this.state, null, 2)))
    this.tail = run.catch((error) => console.warn('The list of projects was not saved', error))
    return this.tail
  }
  private async look(path: string) {
    const found = await mark(path)
    if (found) this.marks.set(path, found); else this.marks.delete(path)
    return found
  }
  /** Whether a plugin has work here at all. One that only waits for some is not worth starting. */
  uses(plugin: string) { return this.state.projects.some(({ path }) => this.marks.get(path)?.plugin === plugin) }
  /** Projects of a plugin have no conversation that would vouch for them. */
  brings(path: string) { return this.marks.has(path) && this.state.projects.some((p) => p.path === path) }

  async opened(path: string) {
    await this.look(path)
    this.state.projects = [{ path, openedAt: Date.now() }, ...this.state.projects.filter((p) => p.path !== path)].slice(0, MOST)
    await this.save()
    this.options.changed()
  }
  /** @param more projects known from somewhere else, such as their conversations */
  async list(more: string[] = [], earlier: string[] = []): Promise<ProjectItem[]> {
    // Until now the window kept the last few by itself.
    if (this.first && earlier.length) {
      this.first = false
      const known = new Set(this.state.projects.map((p) => p.path))
      this.state.projects.push(...earlier.filter((path) => isAbsolute(path) && !known.has(path)).map((path) => ({ path, openedAt: 0 })))
      await this.save()
    }
    const listed = new Map(this.state.projects.map((p) => [p.path, p]))
    return Promise.all([...new Set([...listed.keys(), ...more.filter((p) => typeof p === 'string' && isAbsolute(p))])].map(async (path) => {
      const found = await this.look(path)
      return { path, listed: listed.has(path), openedAt: listed.get(path)?.openedAt ?? 0, ...(found && { plugin: found.plugin, kind: found.kind, file: found.file }) }
    }))
  }
  /** Its folder stays as it is. */
  async remove(path: string) {
    this.state.projects = this.state.projects.filter((p) => p.path !== path)
    await this.save()
    this.options.changed()
  }
  /** The place that is offered for a new one. */
  async place() {
    const last = this.state.place
    return last && await fs.stat(last).then((s) => s.isDirectory(), () => false) ? last : this.options.documents
  }
  kind(key: string) {
    const found = this.options.kinds().find((k) => k.plugin + '/' + k.kind === key)
    if (!found) throw Error('这种项目的插件没有启用，请先在「插件」里启用')
    return found
  }
  /** A name that a folder can have. */
  named(name: string) { return named(String(name)) }
  /** A new folder. With a kind it gets the note that says which plugin shows it. @param content of its file. Without it the plugin makes the file when it is opened. */
  async create(place: string, name: string, key: string, content?: string) {
    if (typeof place !== 'string' || !isAbsolute(place)) throw Error('请选择项目的位置')
    const folder = named(String(name)), kind = key ? this.kind(key) : undefined
    if (!folder) throw Error('请填写项目名称')
    if (kind && !kind.suffix) throw Error('这个插件不能新建项目')
    if (kind?.pick && !content) throw Error('请先选择内容')
    place = await fs.realpath(place).catch(() => { throw Error('选择的位置已不存在') })
    const dir = join(place, folder)
    await fs.mkdir(dir).catch((error) => { throw Error(error.code === 'EEXIST' ? '这个位置已有「' + folder + '」，请换一个名称' : '无法在这个位置新建文件夹') })
    if (kind) try {
      if (content !== undefined) await fs.writeFile(join(dir, folder + kind.suffix), content, { flag: 'wx' })
      await this.note(dir, { plugin: kind.plugin, kind: kind.kind, file: folder + kind.suffix! })
    } catch (error) { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); throw error }
    this.state.place = place
    await this.save()
    return dir
  }
  /** A file that is there already. The folder it lies in becomes the project. */
  async adopt(file: string, key: string) {
    const kind = this.kind(key), path = await fs.realpath(file).catch(() => { throw Error('文件已不存在') }), dir = dirname(path)
    if (!kind.files.some((pattern) => matchesName(pattern, basename(path)))) throw Error('这不是「' + kind.title + '」的文件')
    if (dir === dirname(dir) || dir === await fs.realpath(homedir())) throw Error('请先把文件放进一个单独的文件夹，再打开它')
    const before = await mark(dir)
    if (before && before.file !== basename(path)) throw Error('这个文件夹已经是「' + before.file + '」的项目，请把文件放进另一个文件夹')
    await this.note(dir, { plugin: kind.plugin, kind: kind.kind, file: basename(path) })
    return dir
  }
  private async note(dir: string, value: ProjectMark) {
    await fs.mkdir(join(dir, '.bohu'), { recursive: true })
    await atomicFile(markFile(dir), JSON.stringify({ version: 1, ...value }, null, 2) + '\n')
  }
  register({ handle }: Registry) {
    handle('projects:list', (_, more?: string[], earlier?: string[]) => this.list(Array.isArray(more) ? more : [], Array.isArray(earlier) ? earlier : []))
    handle('projects:remove', (_, path: string) => this.remove(path))
  }
}
