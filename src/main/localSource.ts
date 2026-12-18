import { changeLimit, compareEntries, compareNames } from '@core/directoryUpdates'
import { promises as fs, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { fileTypeOf, IGNORED_DIRS, type Entry, type Resolved, type Completion, type MoveResult } from '@core/types'

const HIDDEN = (name: string) => name.startsWith('.') || name === 'Thumbs.db' || name === 'desktop.ini'

/** 并发上限的 map，避免一个大目录一次开几千个 stat */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let i = 0
  const worker = async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]) } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

async function countChildren(dir: string): Promise<number> {
  try {
    const names = await fs.readdir(dir)
    return names.filter(n => !HIDDEN(n)).length
  } catch { return 0 }
}

type FolderCard = (entry: Entry) => Promise<Entry['plugin']>

export async function statEntry(path: string, withCount = true, folderCard?: FolderCard): Promise<Entry | null> {
  try {
    const st = await fs.stat(path)
    const name = basename(path) || path
    const isDir = st.isDirectory()
    const entry: Entry = {
      id: `${st.dev}-${st.ino}`,
      path, name,
      kind: isDir ? 'dir' : 'file',
      size: st.size,
      mtime: st.mtimeMs,
      fileType: isDir ? undefined : fileTypeOf(name),
      ignored: isDir && IGNORED_DIRS.has(name) ? true : undefined,
    }
    if (isDir && folderCard) entry.plugin = await folderCard(entry)
    if (isDir && withCount && !entry.plugin) entry.childCount = await countChildren(path)
    return entry
  } catch { return null }
}

export async function listUpdates(dir: string, changed: string[]) {
  if (!Array.isArray(changed) || !changed.length || changed.length > changeLimit) return null
  const names = (await fs.readdir(dir)).filter(n => !HIDDEN(n))
  const requested = new Set(changed)
  // Only stat actual directory members, never paths supplied by the caller.
  const entries = await mapLimit(names.filter(n => requested.has(n)), 16, name => statEntry(join(dir, name), false))
  const files = entries.filter((e): e is Entry => e?.kind === 'file')
  if (files.length !== entries.length) return null
  return { names: names.sort(compareNames), changed: files }
}

export async function listDir(dir: string, folderCard?: FolderCard): Promise<Entry[]> {
  const names = (await fs.readdir(dir)).filter(n => !HIDDEN(n))
  const entries = await mapLimit(names, 32, n => statEntry(join(dir, n), true, folderCard))
  const ok = entries.filter((e): e is Entry => !!e)
  // 目录在前，然后按名字自然排序
  ok.sort(compareEntries)
  return ok
}

// ---------- 路径输入 ----------

/** 用户输入 → 绝对路径：支持 ~、file://、带引号的粘贴、相对素材库根目录 */
function expand(input: string, root: string | null): string | null {
  let p = input.trim().replace(/^["']|["']$/g, '')
  if (!p) return null
  if (p.startsWith('file://')) { try { p = fileURLToPath(p) } catch { return null } }
  if (p === '~' || p.startsWith('~/')) p = join(homedir(), p.slice(1))
  if (!isAbsolute(p)) { if (!root) return null; p = join(root, p) }
  return resolve(p)
}

function inside(root: string, p: string) {
  const rel = relative(root, p)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export async function resolveInput(input: string, root: string | null, folderCard?: FolderCard): Promise<Resolved> {
  const abs = expand(input, root)
  if (!abs) return { path: '', exists: false, inRoot: false, hidden: false }
  let path = abs, inRoot = !!root && inside(root, abs)
  // /tmp 与 /private/tmp 这类软链接：按真实路径再比一次，命中就换算回素材库下的写法
  if (root && !inRoot) {
    try {
      const [real, rootReal] = await Promise.all([fs.realpath(abs), fs.realpath(root)])
      if (inside(rootReal, real)) { path = join(root, relative(rootReal, real)); inRoot = true }
    } catch { /* 不存在，下面 stat 会报 */ }
  }
  const hidden = inRoot && relative(root!, path).split(sep).some(seg => HIDDEN(seg))
  const entry = await statEntry(path, true, inRoot && !hidden && path !== root ? folderCard : undefined)
  return { path, exists: !!entry, inRoot, hidden, entry: entry ?? undefined }
}

/** 补全：取最后一个 / 之前的目录，列出以其余部分开头的条目 */
export async function complete(input: string, root: string | null): Promise<Completion> {
  const i = input.lastIndexOf('/')
  const base = i >= 0 ? input.slice(0, i + 1) : ''
  const prefix = (i >= 0 ? input.slice(i + 1) : input).toLowerCase()
  const dir = base ? expand(base, root) : root
  if (!dir) return { base, items: [] }
  try {
    const ents = await fs.readdir(dir, { withFileTypes: true })
    const coll = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
    const items = ents
      .filter(e => (prefix.startsWith('.') || !HIDDEN(e.name)) && e.name.toLowerCase().startsWith(prefix))
      .map(e => ({ name: e.name, dir: e.isDirectory() || (e.isSymbolicLink() && isDirSync(join(dir, e.name))) }))
      .sort((a, b) => (a.dir === b.dir ? coll.compare(a.name, b.name) : a.dir ? -1 : 1))
      .slice(0, 30)
    return { base, items }
  } catch { return { base, items: [] } }
}

function isDirSync(p: string) {
  try { return statSync(p).isDirectory() } catch { return false }
}

// ---------- 移动 ----------

async function exists(p: string) { try { await fs.lstat(p); return true } catch { return false } }

/** 目标文件夹里不冲突的名字：a.jpg → a 2.jpg → a 3.jpg */
export async function freeName(dir: string, name: string) {
  const ext = extname(name), stem = ext ? name.slice(0, -ext.length) : name
  let candidate = name
  for (let i = 2; await exists(join(dir, candidate)); i++) candidate = `${stem} ${i}${ext}`
  return join(dir, candidate)
}

const ERR: Record<string, string> = {
  EACCES: '没有权限', EPERM: '没有权限', EBUSY: '文件正在被占用', ENOENT: '文件已经不在原位置', ENOSPC: '磁盘空间不足', EROFS: '磁盘是只读的',
}

/**
 * 把 src 移到 destDir 下。exactName 用于撤销：必须还原成原名，被占用就报错而不是改名。
 * 同一磁盘直接 rename；跨磁盘先复制再删除。
 */
export async function moveEntry(src: string, destDir: string, exactName?: string, copyAcrossDisks?: (src: string, target: string) => Promise<void>): Promise<MoveResult> {
  try {
    if (exactName && invalidName(exactName)) return { ok: false, error: invalidName(exactName)! }
    if (resolve(dirname(src)) === resolve(destDir) && !exactName) return { ok: false, error: '已经在这个文件夹里' }
    const rel = relative(src, destDir)
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return { ok: false, error: '不能移动到它自己里面' }
    if (!(await fs.stat(destDir)).isDirectory()) return { ok: false, error: '目标不是文件夹' }
    let target: string
    if (exactName) {
      target = join(destDir, exactName)
      if (await exists(target)) return { ok: false, error: `原位置已经有同名的「${exactName}」` }
    } else target = await freeName(destDir, basename(src))
    try {
      await fs.rename(src, target)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
      if (copyAcrossDisks) await copyAcrossDisks(src, target)
      else await fs.cp(src, target, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true })
      await fs.rm(src, { recursive: true })
    }
    return { ok: true, path: target }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? ''
    return { ok: false, error: ERR[code] ?? `移动失败：${(e as Error).message}` }
  }
}

// ---------- 新建与重命名 ----------

const BAD_NAME = /[\/\\:\0]/

export function invalidName(name: string): string | null {
  if (!name.trim()) return '名字不能为空'
  if (BAD_NAME.test(name) || name === '.' || name === '..') return '名字里不能有 / \\ : 这些字符'
  if (name.startsWith('.')) return '以 . 开头会变成隐藏项'
  return null
}

/** 在 dir 下建一个不重名的文件夹，返回路径 */
export async function makeDir(dir: string, name = '未命名文件夹'): Promise<MoveResult> {
  name = name.trim()
  const invalid = invalidName(name)
  if (invalid) return { ok: false, error: invalid }
  try {
    for (;;) {
      const target = await freeName(dir, name)
      try { await fs.mkdir(target); return { ok: true, path: target } }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? ''
    return { ok: false, error: ERR[code] ?? `新建失败：${(e as Error).message}` }
  }
}

/** 同目录内改名；新名字被占用就报错，不自动改名 */
export async function renameEntry(src: string, name: string): Promise<MoveResult> {
  name = name.trim()
  const invalid = invalidName(name)
  if (invalid) return { ok: false, error: invalid }
  const target = join(dirname(src), name)
  if (target === src) return { ok: true, path: src }
  try {
    // 只改大小写时（大小写不敏感的磁盘上）目标"存在"的就是自己
    if (await exists(target)) {
      const [from, to] = await Promise.all([fs.lstat(src), fs.lstat(target)])
      if (from.dev !== to.dev || from.ino !== to.ino) return { ok: false, error: `已经有叫「${name}」的项目了` }
    }
    await fs.rename(src, target)
    return { ok: true, path: target }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? ''
    return { ok: false, error: ERR[code] ?? `重命名失败：${(e as Error).message}` }
  }
}

/** 撤销新建用：只删空文件夹 */
export async function removeEmptyDir(p: string): Promise<MoveResult> {
  try {
    const names = (await fs.readdir(p)).filter(n => n !== '.DS_Store')
    if (names.length) return { ok: false, error: '文件夹里已经有东西了，不删除' }
    await fs.rm(join(p, '.DS_Store'), { force: true })
    await fs.rmdir(p)
    return { ok: true, path: p }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? ''
    return { ok: false, error: ERR[code] ?? `删除失败：${(e as Error).message}` }
  }
}
