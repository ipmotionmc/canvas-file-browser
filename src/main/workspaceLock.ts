import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { connect, createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export interface Holder { kind: 'electron' | 'browser'; url?: string }

// A listening socket disappears with its process, so a crash never leaves the workspace locked.
function address(userData: string) {
  const name = 'bohu-' + createHash('sha256').update(resolve(userData)).digest('hex').slice(0, 20)
  return process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(), name + '.sock')
}
function ask(path: string) {
  return new Promise<Holder | null>(done => {
    const socket = connect(path)
    let text = ''
    socket.setTimeout(2000, () => { socket.destroy(); done({ kind: 'electron' }) })
    socket.on('data', chunk => { text += chunk })
    socket.on('error', () => done(null))
    socket.on('end', () => { try { done(JSON.parse(text)) } catch { done({ kind: 'electron' }) } })
  })
}
function listen(path: string, holder: Holder) {
  return new Promise<Server | null>((done, fail) => {
    const server = createServer(socket => { socket.on('error', () => {}); socket.end(JSON.stringify(holder)) })
    server.once('error', error => (error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? done(null) : fail(error))
    server.listen(path, () => { server.unref(); done(server) })
  })
}

/** Sessions and media jobs have one writer: either the client or the browser edition. */
export async function claimWorkspace(userData: string, holder: Holder): Promise<{ release(): void } | { holder: Holder }> {
  const path = address(userData)
  for (let attempt = 0; attempt < 3; attempt++) {
    const server = await listen(path, holder)
    if (server) return { release: () => { server.close() } }
    const other = await ask(path)
    if (other) return { holder: other }
    await fs.unlink(path).catch(() => {}) // Left by a crashed process.
  }
  throw Error('无法锁定工作区')
}

/** Clients released before this lock existed only leave Chromium's own marker (hostname-pid). */
export async function electronRunning(userData: string) {
  try {
    const pid = Number((await fs.readlink(join(userData, 'SingletonLock'))).split('-').at(-1))
    if (!Number.isInteger(pid) || pid <= 0) return false
    process.kill(pid, 0)
    return true
  } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
}
