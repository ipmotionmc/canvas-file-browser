import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { LAYOUT_FILE, missingLayout, type LayoutWrite, type LayoutSaveResult } from '@core/directoryLayout'
import { readLayout, saveLayouts } from './layoutRepository'
import { applyPatch, isPatch } from '@core/layoutPatch'
import { missing, projectDir } from './projectStorage'

// Each folder owns its own coordinates, so moving a subtree also moves its layout.
// Older clients used a visible layout.json. Only adopt documents of our format.
export async function projectLayoutDirectory(dir: string, create = false) {
  const hidden = await projectDir(dir, '', create).catch((error) => {
    if (!missing(error)) throw error
    return null
  })
  if (hidden) {
    try {
      await fs.lstat(join(hidden, LAYOUT_FILE))
      return hidden
    } catch (error) {
      if (!missing(error)) throw error
    }
  }
  const old = await readLayout(dir)
  if (old.error) throw Error(old.error)
  if (!old.document) return hidden
  if (!create) return dir
  if (!hidden) throw Error('无法创建布局目录')
  // Keep the original available as a backup. A deleted layout must not
  // fall back to an obsolete revision after an undo.
  const source = join(dir, LAYOUT_FILE)
  const target = join(hidden, LAYOUT_FILE)
  await fs.link(source, target)
  try {
    const [a, b] = await Promise.all([fs.lstat(source), fs.lstat(target)])
    if (!a.isFile() || a.dev !== b.dev || a.ino !== b.ino) throw Error('布局文件已变化')
    const backup = join(hidden, 'layout.legacy-' + old.revision + '.json')
    await fs.link(source, backup)
    await fs.unlink(source)
  } catch (error) {
    await fs.unlink(target).catch(() => {})
    throw error
  }
  return hidden
}

export async function readProjectLayout(dir: string) {
  try {
    const path = await projectLayoutDirectory(dir)
    return path ? await readLayout(path) : missingLayout()
  } catch (error) {
    return { ...missingLayout(), error: String(error) }
  }
}

export async function saveProjectLayouts(writes: LayoutWrite[]): Promise<LayoutSaveResult> {
  try {
    const mapped = []
    for (const w of writes) {
      const path = await projectLayoutDirectory(w.path, true)
      if (!path) throw Error('无法创建布局目录')
      mapped.push({ ...w, path })
    }
    const result = await saveLayouts(mapped)
    if (!result.ok) return result
    // Undoing a group must leave its folder empty. Never remove a project
    // container that still holds sessions, recordings or other metadata.
    for (const w of mapped) if (w.document === null) await fs.rmdir(w.path).catch(() => {})
    return { ok: true, snapshots: result.snapshots.map((s, i) => ({ ...s, path: writes[i].path })) }
  } catch (error) {
    return { ok: false, error: String(error) }
  }
}

/** Saves a change that says what it touched even when somebody else has saved since it was started. */
export async function mergeProjectLayouts(writes: LayoutWrite[]): Promise<LayoutSaveResult> {
  for (let attempt = 1; ; attempt++) {
    const current = await Promise.all(writes.map(async w => {
      const { document, revision, error } = await readProjectLayout(w.path)
      if (error || revision === w.expectedRevision || !w.document || !isPatch(w.patch)) return w
      return { path: w.path, expectedRevision: revision, document: revision ? applyPatch(document, w.patch).document : w.document }
    }))
    const result = await saveProjectLayouts(current)
    if (result.ok || !result.conflict || attempt === 5 || !writes.some(w => w.document && isPatch(w.patch))) return result
    await new Promise(done => setTimeout(done, 20 * attempt))
  }
}
