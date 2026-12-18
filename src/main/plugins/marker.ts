import { createHash, randomUUID } from 'node:crypto'
import { lstat, open, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const revision = (text: string) => createHash('sha256').update(text).digest('hex')
const pending = new Set<string>()

// Coordinate sessions in this host. Check the original bytes and identity
// again after the native prompt and temp-file write, right before replacement.
export async function replaceMarker(path: string, expected: string, text: string,
  read: () => Promise<string>, current: () => boolean, confirm: () => Promise<boolean>) {
  if (pending.has(path)) return 409
  pending.add(path)
  const tmp = join(dirname(path), '.' + randomUUID() + '.tmp')
  let created = false
  try {
    const before = await lstat(path)
    if (revision(await read()) !== expected) return 409
    if (!current()) return 410
    if (!await confirm()) return 403
    if (!current()) return 410
    if (revision(await read()) !== expected) return 409
    const handle = await open(tmp, 'wx', 0o600)
    created = true
    try {
      await handle.writeFile(text)
      if (process.platform !== 'win32') await handle.chmod(before.mode & 0o777)
      await handle.sync()
    } finally { await handle.close() }
    if (revision(await read()) !== expected) return 409
    const latest = await lstat(path)
    if (latest.dev !== before.dev || latest.ino !== before.ino || latest.ctimeMs !== before.ctimeMs) return 409
    if (!current()) return 410
    await rename(tmp, path)
    created = false
    return 204
  } finally {
    if (created) await unlink(tmp).catch(() => {})
    pending.delete(path)
  }
}
