import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createMediaService } from '../main/media/bootstrap'
import { loadMediaConfig } from '../main/media/credentials'
import { sips, thumbnailCache } from '../main/thumbnailCache'
import { Workspace } from '../main/workspace'
import { claimWorkspace, electronRunning } from '../main/workspaceLock'
import type { FileClipboard } from '../main/fileOperations'
import { localServer } from './server'

const profile = () => process.env.BOHU_DATA_DIR ? resolve(process.env.BOHU_DATA_DIR)
  : join(process.platform === 'darwin' ? join(homedir(), 'Library/Application Support')
    : process.platform === 'win32' ? process.env.APPDATA ?? join(homedir(), 'AppData/Roaming')
      : process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'canvas-file-browser')

// Files copied here are pasted here. The system pasteboard belongs to the client.
function memoryClipboard(): FileClipboard {
  let value: { paths: string[]; token: string | null } = { paths: [], token: null }
  return {
    read: async () => value,
    write: async (paths, token) => { value = { paths, token } },
    clear: async token => { if (value.token === token) value = { paths: [], token: null } },
  }
}

async function start() {
  const userData = profile(), port = Number(process.env.PORT ?? 8790)
  await fs.mkdir(userData, { recursive: true, mode: 0o700 })
  const url = 'http://127.0.0.1:' + port
  if (await electronRunning(userData)) throw Error('客户端正在运行，请先退出客户端。两者共用会话和生成任务，同一时间只能打开一个')
  const claim = await claimWorkspace(userData, { kind: 'browser', url })
  if ('holder' in claim) throw Error(claim.holder.kind === 'browser' ? '浏览器版已在运行，请使用原来终端里的链接' : '客户端正在运行，请先退出客户端')
  let workspace: Workspace
  const local = localServer({ publicDir: join(__dirname, 'public'), platform: process.platform, serve: (...args) => workspace.serve(...args), pluginOpen: token => workspace.plugins.isOpen(token), forward: { request: (...args) => workspace.plugins.forward.request(...args), upgrade: (...args) => workspace.plugins.forward.upgrade(...args) } })
  // Keys saved by the client are encrypted for it. Leave its unfinished jobs alone without them.
  const locked = await fs.access(join(userData, '.media-keys.enc')).then(() => true, () => false)
  workspace = new Workspace({
    userData, registry: local.registry, broadcast: local.broadcast, assets: '/api/asset/', plugins: { pages: token => '/plugin/' + token + '/', origins: token => local.pageOrigin() + '/plugin/' + token + '/', builtin: join(__dirname, 'plugins'), servers: join(__dirname, 'server-plugins') }, clipboard: memoryClipboard(),
    trash: async () => { throw Error('请在客户端中删除文件') },
    thumbnail: thumbnailCache(() => join(userData, 'thumbs'), async (path, file, size, type) =>
      type === 'image' && process.platform === 'darwin' && await sips(path, file, size) ? fs.readFile(file) : null),
    media: async observe => {
      const config = await loadMediaConfig(userData)
      return createMediaService(userData, observe, config, !locked || !!config.credentials.service)
    },
  })
  await workspace.start()
  await local.listen(port)
    .catch(error => { throw error.code === 'EADDRINUSE' ? Error(`端口 ${port} 已被占用，可用 PORT=端口号 指定其他端口`) : error })
  const link = url + '/?key=' + local.key
  console.log('浏览器版已启动，按 Ctrl+C 停止\n' + link)
  if (!process.argv.includes('--no-open')) {
    const [command, ...args] = process.platform === 'darwin' ? ['open', link] : process.platform === 'win32' ? ['explorer', link] : ['xdg-open', link]
    spawn(command, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
  }
  let stopping = false
  const stop = () => {
    if (stopping) process.exit(1)
    stopping = true
    local.close()
    void workspace.dispose().finally(() => { claim.release(); process.exit(0) })
  }
  process.on('SIGINT', stop).on('SIGTERM', stop)
}
void start().catch(error => { console.error('启动失败：' + (error instanceof Error ? error.message : error)); process.exit(1) })
