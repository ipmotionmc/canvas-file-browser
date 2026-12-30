import { watch, promises as fs, type FSWatcher } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { basename, dirname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import { editSkillDocument, maxSkillBytes, readSkillDocument, skillName, writeSkillDocument } from '@core/skillDocument'
import { byOrder, type Skill, type SkillDraft, type SkillInfo, type SkillScope } from '@core/skills'
import type { Broadcast, Registry } from '../host'
import { atomicFile } from '../projectStorage'

const MAX_FILES = 500, MAX_BYTES = 100 * 1024 * 1024
const saved = z.object({ version: z.literal(1), /** What somebody here agreed to, by project and name. */ allowed: z.record(z.string(), z.string()), /** What the library had when a skill was installed from it, by name. */ installed: z.record(z.string(), z.string()).default({}) })
const draft = z.object({ id: z.string().optional(), scope: z.enum(['user', 'project']), title: z.string().trim().min(1).max(64), summary: z.string().max(1024), instructions: z.string().trim().min(1), slug: z.string().optional() })
export const projectSkills = (root: string) => join(root, '.bohu', 'skills')

interface Options {
  userData: string
  /** Skills that come with the application and can be installed. */
  library?: string
  root(): string | null
  broadcast: Broadcast
  trash(path: string): Promise<void>
}
type Held = { path: string; size: number; stamp: string }

/** Skills are folders with a SKILL.md: one's own and those of the open project. */
export class SkillStore {
  private state: z.infer<typeof saved> = { version: 1, allowed: {}, installed: {} }
  private digests = new Map<string, { stamp: string; digest: string }>()
  private watchers: FSWatcher[] = []
  private watched = ''
  private timer?: NodeJS.Timeout
  private tail: Promise<unknown> = Promise.resolve()
  private readonly file: string
  readonly own: string
  constructor(private options: Options) { this.file = join(options.userData, 'skills.json'); this.own = join(options.userData, 'skills') }

  async start(registry: Registry) {
    try { this.state = saved.parse(JSON.parse(await fs.readFile(this.file, 'utf8'))) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Agreed skills could not be read, all are asked for again', error) }
    await fs.mkdir(this.own, { recursive: true })
    const { handle } = registry
    handle('skills:list', () => this.list())
    handle('skills:allow', (_, id: string, digest: string) => this.allow(String(id), String(digest)))
    handle('skills:save', (_, value: SkillDraft) => this.save(value))
    handle('skills:remove', (_, id: string) => this.remove(String(id)))
    handle('skills:install', (_, id: string) => this.install(String(id)))
    handle('skills:copy', (_, id: string) => this.copy(String(id)))
    handle('skills:adopt', (_, list: Skill[]) => this.adopt(list))
  }
  /** One change at a time. */
  private queue<T>(work: () => Promise<T>) { const run = this.tail.then(work, work); this.tail = run.catch(() => {}); return run }
  private changed() { this.options.broadcast('skills:changed') }
  private place(scope: SkillScope) {
    if (scope === 'user') return this.own
    const root = this.options.root()
    if (!root) throw Error('请先打开项目')
    return projectSkills(root)
  }
  private key = (dir: string) => createHash('sha256').update(dir).digest('hex').slice(0, 32)

  /** Everything in the folder. A link could point at anything on this computer. */
  private async held(dir: string) {
    const files: Held[] = []
    let bytes = 0
    const walk = async (at: string): Promise<void> => {
      for (const item of (await fs.readdir(at, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
        if (item.name === '.DS_Store' || item.name === '.git') continue
        const path = join(at, item.name)
        if (item.isDirectory()) { await walk(path); continue }
        const name = relative(dir, path).split(sep).join('/')
        if (!item.isFile()) throw Error('技能文件夹不能包含链接：' + name)
        const { size, mtimeMs, ctimeMs } = await fs.stat(path)
        bytes += size
        files.push({ path: name, size, stamp: [name, size, mtimeMs, ctimeMs].join() })
        if (files.length > MAX_FILES || bytes > MAX_BYTES) throw Error('技能文件夹过大，最多 500 个文件、100 MB')
      }
    }
    await walk(dir)
    return files
  }
  private async digest(dir: string, files: Held[]) {
    const stamp = files.map(f => f.stamp).join('\n'), known = this.digests.get(dir)
    if (known?.stamp === stamp) return known.digest
    const hash = createHash('sha256')
    for (const { path } of files) hash.update(path + '\0').update(createHash('sha256').update(await fs.readFile(join(dir, path))).digest())
    const digest = hash.digest('hex')
    this.digests.set(dir, { stamp, digest })
    return digest
  }
  private async read(scope: SkillInfo['scope'], dir: string): Promise<SkillInfo | undefined> {
    const name = basename(dir), id = scope + ':' + name
    try {
      const files = await this.held(dir), main = files.find(f => f.path === 'SKILL.md')
      // Any other folder that happens to be here.
      if (!main) return
      if (main.size > maxSkillBytes) throw Error('SKILL.md 超过 160 KB，请把资料拆到同一文件夹的其他文件里')
      const skill = readSkillDocument(await fs.readFile(join(dir, 'SKILL.md'), 'utf8'), id)
      const info: SkillInfo = { ...skill, scope, files: files.filter(f => f !== main).map(f => f.path) }
      if (scope !== 'project') return info
      const digest = await this.digest(dir, files), agreed = this.state.allowed[this.key(dir)]
      return { ...info, digest, ...(agreed !== digest && { ask: agreed ? 'changed' : 'new' }) }
    } catch (error) {
      return { id, scope, title: name, summary: '', instructions: '', files: [], problem: error instanceof Error ? error.message : String(error) }
    }
  }
  private async folder(scope: SkillInfo['scope'], dir: string) {
    const items = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    const found = await Promise.all(items.filter(i => i.isDirectory() && !i.name.startsWith('.')).map(i => this.read(scope, join(dir, i.name))))
    return found.filter(s => s !== undefined)
  }
  async list(): Promise<SkillInfo[]> {
    const root = this.options.root(), project = root ? projectSkills(root) : undefined
    const { library } = this.options
    const [own, shared, offered] = await Promise.all([this.folder('user', this.own), project ? this.folder('project', project) : [], library ? this.folder('library', library) : []])
    await Promise.all(own.map(async skill => { const update = await this.newer(skill.id); if (update) skill.update = update }))
    this.watch([this.own, ...(project ? [project] : [])])
    // Nothing takes the place of another skill before it can be used itself.
    const names = new Set<string>(), all: SkillInfo[] = []
    for (const skill of [...shared, ...own]) {
      const name = skill.id.replace(/^(user|project):/, '')
      if (names.has(name)) continue
      if (!skill.problem && !skill.ask) names.add(name)
      all.push(skill)
    }
    const here = new Set(own.map(s => s.id.slice('user:'.length)))
    return [...all, ...offered.filter(s => !s.problem && !here.has(s.id.slice('library:'.length))).sort(byOrder)]
  }
  private watch(places: string[]) {
    const wanted = places.join('\n')
    if (wanted === this.watched && this.watchers.length === places.length) return
    for (const watcher of this.watchers.splice(0)) watcher.close()
    this.watched = wanted
    for (const place of places) {
      try {
        const watcher = watch(place, { recursive: true, persistent: false }, () => {
          clearTimeout(this.timer)
          this.timer = setTimeout(() => this.changed(), 250)
        })
        watcher.on('error', () => { watcher.close(); this.watchers = this.watchers.filter(w => w !== watcher) })
        this.watchers.push(watcher)
      } catch { /* Not there yet. The next look at the list tries again. */ }
    }
  }

  /** Where a skill is. */
  dir(id: string) {
    const [, scope, name] = /^(user|project):([^/\\]+)$/.exec(id) ?? []
    if (!scope || name.startsWith('.')) throw Error('找不到这个技能，请刷新')
    return join(this.place(scope as SkillScope), name)
  }
  /** The folder an agent may read for this turn. Nothing for a skill that is only text, or is gone since it was chosen. */
  async files(id?: string) {
    if (!id || !/^(user|project):/.test(id) || (id.startsWith('project:') && !this.options.root())) return
    const dir = this.dir(id), skill = await this.read(id.startsWith('user:') ? 'user' : 'project', dir)
    if (!skill?.files.length) return
    if (skill.ask) throw Error('技能「' + skill.title + '」的文件有变化，请重新选择后再发送')
    return await fs.realpath(dir)
  }
  private agree(dir: string, digest: string) {
    this.state.allowed[this.key(dir)] = digest
    return this.keep()
  }
  private keep() {
    return fs.mkdir(this.options.userData, { recursive: true }).then(() => atomicFile(this.file, JSON.stringify(this.state, null, 2)))
  }
  /** @param digest what the person was shown. Agreement covers exactly that. */
  allow(id: string, digest: string) {
    return this.queue(async () => {
      const dir = this.dir(id), skill = await this.read('project', dir)
      if (!id.startsWith('project:') || !skill?.digest) throw Error('找不到这个技能，请刷新')
      if (skill.digest !== digest) throw Error('技能刚刚有变化，请重新确认')
      await this.agree(dir, digest)
      this.changed()
      return this.list()
    })
  }
  private async free(place: string, name: string) {
    for (let n = 1; ; n++) {
      const dir = join(place, n > 1 ? name.slice(0, 60) + '-' + n : name)
      if (!await fs.lstat(dir).catch(() => undefined)) return dir
    }
  }
  /** Written here, so there is nothing to ask. */
  private async mine(dir: string) { if (dirname(dir) !== this.own) await this.agree(dir, await this.digest(dir, await this.held(dir))) }
  private async write(place: string, skill: Pick<Skill, 'title' | 'summary' | 'instructions' | 'slug'>) {
    const dir = await this.free(place, skill.slug && skillName(skill.slug) === skill.slug ? skill.slug : skillName(skill.title) || 'skill-' + randomUUID().slice(0, 6))
    const text = writeSkillDocument(skill, basename(dir))
    readSkillDocument(text, '')
    await fs.mkdir(dir, { recursive: true })
    await atomicFile(join(dir, 'SKILL.md'), text)
    return dir
  }
  save(value: SkillDraft) {
    return this.queue(async () => {
      const skill = draft.parse(value)
      let dir: string
      if (skill.id) {
        dir = this.dir(skill.id)
        const file = join(dir, 'SKILL.md'), before = await this.read(skill.id.startsWith('user:') ? 'user' : 'project', dir)
        const text = editSkillDocument(await fs.readFile(file, 'utf8'), skill)
        readSkillDocument(text, '')
        await atomicFile(file, text)
        // Editing the text agrees to nothing that is beside it.
        if (!before?.ask) await this.mine(dir)
      } else {
        dir = await this.write(this.place(skill.scope), skill)
        await this.mine(dir)
      }
      this.changed()
      return (dirname(dir) === this.own ? 'user:' : 'project:') + basename(dir)
    })
  }
  remove(id: string) {
    return this.queue(async () => {
      const dir = this.dir(id)
      await this.discard(dir)
      if (id.startsWith('user:') && this.state.installed[basename(dir)]) { delete this.state.installed[basename(dir)]; await this.keep() }
      this.changed()
    })
  }
  /** Without a trash it is put aside instead, never deleted. */
  private async discard(dir: string) {
    await this.options.trash(dir).catch(async () => {
      const aside = join(this.options.userData, 'removed-skills')
      await fs.mkdir(aside, { recursive: true })
      await fs.cp(dir, await this.free(aside, basename(dir)), { recursive: true })
      await fs.rm(dir, { recursive: true })
    })
  }
  private whole = async (dir: string) => this.digest(dir, await this.held(dir))
  /** Whether the library has another version of an installed skill than the one that was installed. */
  private async newer(id: string): Promise<SkillInfo['update']> {
    const name = id.slice('user:'.length), had = this.state.installed[name], { library } = this.options
    if (!had || !library) return
    const now = await this.whole(join(library, name)).catch(() => undefined)
    if (!now || now === had) return
    const mine = await this.whole(join(this.own, name)).catch(() => undefined)
    // It was brought up to date by hand.
    return mine === now ? undefined : mine === had ? 'new' : 'edited'
  }
  /** Installs a skill of the library, or its present version over the one that is here, which goes to the trash. */
  install(id: string) {
    return this.queue(async () => {
      const [, name] = /^(?:library|user):([^/\\.][^/\\]*)$/.exec(id) ?? [], { library } = this.options
      if (!name || !library) throw Error('找不到这个技能，请刷新')
      const from = join(library, name), digest = await this.whole(from).catch(() => { throw Error('找不到这个技能，请刷新') }), dir = join(this.own, name)
      if (await fs.lstat(dir).catch(() => undefined)) {
        if (!await this.newer('user:' + name)) throw Error('「我的」里已有同名技能 ' + name + '，请先删除它')
        await this.discard(dir)
      }
      const made = await this.bring(from)
      this.state.installed[name] = digest
      await this.keep()
      this.changed()
      return made
    })
  }
  private async bring(from: string) {
    const skill = readSkillDocument(await fs.readFile(join(from, 'SKILL.md'), 'utf8'), ''), files = await this.held(from), dir = join(this.own, skill.slug!)
    if (await fs.lstat(dir).catch(() => undefined)) throw Error('「我的」里已有同名技能 ' + skill.slug + '，请先删除它')
    // Complete or not at all.
    const half = join(this.own, '.' + randomUUID())
    try {
      for (const { path } of files) { await fs.mkdir(dirname(join(half, path)), { recursive: true }); await fs.copyFile(join(from, path), join(half, path)) }
      await fs.rename(half, dir)
    } catch (error) { await fs.rm(half, { recursive: true, force: true }); throw error }
    return 'user:' + skill.slug
  }
  /** Keeps a project's skill for every project. */
  copy(id: string) {
    return this.queue(async () => {
      const dir = this.dir(id), skill = await this.read('project', dir)
      if (skill?.ask) throw Error('请先确认这个技能，再存为个人技能')
      const made = await this.bring(dir)
      this.changed()
      return made
    })
  }
  /** Takes in one skill, or every skill in a folder of them. */
  take(from: string) {
    return this.queue(async () => {
      const has = (dir: string) => fs.stat(join(dir, 'SKILL.md')).then(s => s.isFile(), () => false)
      const one = await has(from), inside = one ? [] : (await fs.readdir(from, { withFileTypes: true })).filter(i => i.isDirectory()).map(i => join(from, i.name))
      const found = one ? [from] : (await Promise.all(inside.map(async dir => await has(dir) ? dir : ''))).filter(Boolean)
      if (!found.length) throw Error('这个文件夹里没有 SKILL.md')
      const made: string[] = [], failed: string[] = []
      for (const dir of found) await this.bring(dir).then(id => { made.push(id) }, error => { failed.push(basename(dir) + '：' + (error as Error).message) })
      if (made.length) this.changed()
      return { made, failed }
    })
  }
  /** Skills that earlier versions kept inside the interface. Coming again with the same ones changes nothing. */
  adopt(list: unknown) {
    return this.queue(async () => {
      const own = await this.folder('user', this.own), failed: string[] = []
      for (const value of z.array(z.unknown()).max(500).parse(list)) {
        try {
          const skill = draft.omit({ scope: true, id: true }).parse(value)
          if (own.some(s => s.title === skill.title && s.instructions === skill.instructions)) continue
          await this.write(this.own, skill)
        } catch (error) { failed.push(String((value as Skill | null)?.title)); console.warn('A skill could not be moved into a folder', error) }
      }
      this.changed()
      return failed
    })
  }
  dispose() { clearTimeout(this.timer); for (const watcher of this.watchers.splice(0)) watcher.close() }
}
