import { promises as fs } from 'node:fs'
import { join, relative, isAbsolute } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { LAYOUT_FILE, missingLayout, parseDirectoryLayout, type LayoutSnapshot, type LayoutWrite, type LayoutSaveResult } from '@core/directoryLayout'

const LIMIT = 4 * 1024 * 1024
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

class Conflict extends Error {}

async function rawLayout(dir: string): Promise<string | null> {
  const path = join(dir, LAYOUT_FILE)
  try {
    const st = await fs.lstat(path)
    if (!st.isFile() || st.isSymbolicLink()) throw new Error('layout.json 必须是普通文件，不能是目录或符号链接。')
    if (st.size > LIMIT) throw new Error('layout.json 超过 4 MB。')
    return await fs.readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
export async function readLayout(dir: string): Promise<LayoutSnapshot> {
  try {
    const raw = await rawLayout(dir)
    if (raw === null) return missingLayout()
    try { return { document: parseDirectoryLayout(JSON.parse(raw)), revision: hash(raw) } }
    catch (error) { return { document: null, revision: hash(raw), error: errorText(error) } }
  } catch (error) { return { ...missingLayout(), error: errorText(error) } }
}

/** Resolve symlinks as well as lexical paths before granting layout write access. */
export async function layoutDirectoryInRoot(root: string, dir: string) {
  const [base, path] = await Promise.all([fs.realpath(root), fs.realpath(dir)])
  const rel = relative(base, path)
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel) || !(await fs.stat(path)).isDirectory()) throw new Error('布局目录不在当前素材库内。')
  return path
}

// One queue for all windows; exclusive lock files also coordinate cooperating external writers.
let tail: Promise<unknown> = Promise.resolve()
export function saveLayouts(writes: LayoutWrite[]): Promise<LayoutSaveResult> {
  const job = tail.then(() => saveBatch(writes))
  tail = job.catch(() => {})
  return job
}
async function saveBatch(writes: LayoutWrite[]): Promise<LayoutSaveResult> {
  const locks: string[] = [], staged: string[] = []
  const records: { path: string; before: string | null; after: string | null; temp: string }[] = []
  const committed: typeof records = []
  try {
    if (!Array.isArray(writes) || !writes.length || writes.length > 128 || new Set(writes.map(w => w.path)).size !== writes.length) throw new Error('布局保存请求无效。')
    for (const w of [...writes].sort((a, b) => a.path.localeCompare(b.path))) {
      const lock = join(w.path, '.layout.lock')
      const handle = await fs.open(lock, 'wx')
      locks.push(lock); await handle.close()
    }
    for (const w of writes) {
      const before = await rawLayout(w.path)
      if (before !== null) parseDirectoryLayout(JSON.parse(before))
      if ((before === null ? null : hash(before)) !== w.expectedRevision) throw new Conflict('布局已被其他窗口或 Agent 修改，本次排版未覆盖它。请在更新后的布局上重试。')
      const temp = join(w.path, `.layout-${randomUUID()}.tmp`)
      staged.push(temp)
      if (w.document === null) {
        if (before === null) throw Error('没有可还原的布局')
        records.push({ path: w.path, before, after: null, temp })
        continue
      }
      const after = JSON.stringify(parseDirectoryLayout(w.document), null, 2) + '\n'
      if (Buffer.byteLength(after) > LIMIT) throw new Error('布局超过 4 MB。')
      const handle = await fs.open(temp, 'wx')
      try { await handle.writeFile(after); await handle.sync() } finally { await handle.close() }
      records.push({ path: w.path, before, after, temp })
    }
    for (const record of records) {
      if (await rawLayout(record.path) !== record.before) throw new Conflict('保存期间布局被修改，本次操作已取消。')
      if (record.after === null) await fs.unlink(join(record.path, LAYOUT_FILE))
      else await fs.rename(record.temp, join(record.path, LAYOUT_FILE))
      committed.push(record)
    }
    return { ok: true, snapshots: records.map(r => ({ path: r.path, snapshot: r.after === null ? missingLayout() : { document: JSON.parse(r.after), revision: hash(r.after) } })) }
  } catch (error) {
    // Best effort rollback of this batch only; never overwrite a later external edit.
    let rollbackFailed = false
    for (const r of [...committed].reverse()) {
      try {
        if (await rawLayout(r.path) !== r.after) { rollbackFailed = true; continue }
        if (r.before === null) await fs.unlink(join(r.path, LAYOUT_FILE))
        else { await fs.writeFile(r.temp, r.before, { flag: 'wx' }); await fs.rename(r.temp, join(r.path, LAYOUT_FILE)) }
      } catch { rollbackFailed = true }
    }
    const locked = (error as NodeJS.ErrnoException).code === 'EEXIST'
    const message = locked ? '布局正在被其他操作编辑（.layout.lock），请稍后重试。' : errorText(error)
    return { ok: false, error: message + (rollbackFailed ? ' 部分目录未能回滚，请检查重新读取的布局。' : ''), ...((locked || error instanceof Conflict) && !rollbackFailed && { conflict: true as const }) }
  } finally {
    await Promise.all([...staged, ...locks].map(p => fs.unlink(p).catch(() => {})))
  }
}
