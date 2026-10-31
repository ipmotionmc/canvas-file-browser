import { promises as fs, constants, type Stats } from 'node:fs'
import { basename, join } from 'node:path'
import type { FileTask } from './fileTask'

export interface CopyPlan { path: string; stat: Stats; children?: CopyPlan[] }

export class CopyCollision extends Error {
  constructor(readonly destination: string) { super('目标名称已被占用') }
}

/** Walk links as leaf entries, including dangling links. Never traverse their targets. */
export async function planCopy(path: string, task: FileTask): Promise<CopyPlan> {
  const stat = await fs.lstat(path)
  if (!stat.isDirectory() && !stat.isFile() && !stat.isSymbolicLink()) throw new Error('不支持复制这种文件类型')
  task.update({ currentName: basename(path) })
  task.discover(stat.isFile() ? stat.size : 0)
  const plan: CopyPlan = { path, stat }
  if (stat.isDirectory()) {
    plan.children = []
    for (const name of await fs.readdir(path)) plan.children.push(await planCopy(join(path, name), task))
  }
  return plan
}

/** Cross-disk moves must not remove a source tree that gained or changed files during copying. */
export async function verifyCopySource(plan: CopyPlan): Promise<void> {
  const current = await fs.lstat(plan.path), before = plan.stat
  if (current.ino !== before.ino || current.dev !== before.dev || current.mode !== before.mode ||
      current.size !== before.size || current.mtimeMs !== before.mtimeMs) throw new Error('复制期间源文件发生变化，已保留原文件，请重试')
  for (const child of plan.children ?? []) await verifyCopySource(child)
}

const cloneUnavailable = new Set(['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EINVAL'])

/** Reserve every destination exclusively. Failure removes only this operation's partial copy. */
export async function copyPlanned(plan: CopyPlan, target: string, task: FileTask, tryClone = true): Promise<void> {
  const { path, stat } = plan
  const current = await fs.lstat(path)
  if (current.ino !== stat.ino || current.dev !== stat.dev || current.mode !== stat.mode ||
      (stat.isFile() && (current.size !== stat.size || current.mtimeMs !== stat.mtimeMs))) throw new Error('源文件已变化，请重新复制')
  task.update({ currentName: basename(path) })
  let reserved = false
  try {
    if (stat.isDirectory()) {
      await fs.mkdir(target, { mode: 0o700 }); reserved = true
      for (const child of plan.children ?? []) await copyPlanned(child, join(target, basename(child.path)), task, tryClone)
      await fs.chmod(target, stat.mode)
      await fs.utimes(target, stat.atime, stat.mtime)
    } else if (stat.isSymbolicLink()) {
      await fs.symlink(await fs.readlink(path), target); reserved = true
    } else {
      if (stat.size < 8 * 1024 * 1024) {
        await fs.copyFile(path, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
        reserved = true
        task.advance(stat.size)
      } else {
        let cloned = false
        if (tryClone) {
          try {
            await fs.copyFile(path, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE)
            reserved = true; cloned = true; task.advance(stat.size)
          }
          catch (error) { if (!cloneUnavailable.has((error as NodeJS.ErrnoException).code ?? '')) throw error }
        }
        // A failed clone can remove its destination; re-reserve exclusively before fallback.
        if (!cloned) await copyChunks(path, target, stat.size, task, () => { reserved = true })
      }
      const after = await fs.lstat(path)
      if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ino !== stat.ino) throw new Error('源文件在复制时发生变化，请重试')
      await fs.chmod(target, stat.mode)
      await fs.utimes(target, stat.atime, stat.mtime)
    }
    task.advance(0, 1)
  } catch (error) {
    if (reserved) await fs.rm(target, { recursive: true, force: true }).catch(() => {})
    if (!reserved && (error as NodeJS.ErrnoException).code === 'EEXIST') throw new CopyCollision(target)
    throw error
  }
}

/** On disks without clone support, report bytes only after they have been written. */
async function copyChunks(from: string, target: string, size: number, task: FileTask, reserved: () => void) {
  const input = await fs.open(from, 'r')
  try {
    const output = await fs.open(target, 'wx', 0o600)
    reserved()
    try {
      const buffer = Buffer.allocUnsafe(1024 * 1024)
      let remaining = size
      while (remaining > 0) {
        const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, remaining), null)
        if (!bytesRead) throw new Error('源文件在复制时发生变化，请重试')
        let written = 0
        while (written < bytesRead) {
          const { bytesWritten } = await output.write(buffer, written, bytesRead - written, null)
          if (!bytesWritten) throw new Error('无法继续写入目标磁盘')
          written += bytesWritten
          task.advance(bytesWritten)
        }
        remaining -= bytesRead
      }
    } finally { await output.close() }
  } finally { await input.close() }
}
