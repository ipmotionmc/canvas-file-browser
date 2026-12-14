import { configuredObjects } from './objects'
import { codexPlanner } from './planner'
import { detectAgents } from '../../src/main/agents/discovery'
import { workspaceService } from './server'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { loadMediaConfig, readMediaCredentials } from '../../src/main/media/credentials'
import { CloudMediaProvider } from '../../src/main/media/provider'

async function start() {
  if (process.env.WORKSPACE_ENV_FILE) process.loadEnvFile(process.env.WORKSPACE_ENV_FILE)
  const env = process.env
  const port = Number(env.PORT ?? 8780)
  const local = process.argv.includes('--local')
  const host = local ? '127.0.0.1' : (env.HOST ?? '127.0.0.1')
  const file = local
    ? (env.LOCAL_WORKSPACE_DB ?? 'workspace-local.sqlite')
    : (env.WORKSPACE_DB ?? 'workspace.sqlite')
  const useDesktop = local && process.platform === 'darwin' && process.argv.includes('--media')
  const media =
    useDesktop || env.WORKSPACE_MEDIA === '1'
      ? {
          directory: resolve(file + '.media'),
          provider: new CloudMediaProvider(
            useDesktop
              ? (await loadMediaConfig(resolve(homedir(), 'Library/Application Support/canvas-file-browser')))
                  .credentials
              : await readMediaCredentials(env.CANVAS_MEDIA_CREDENTIALS_FILE)
          ),
        }
      : undefined
  const codex =
    local && process.argv.includes('--agent')
      ? (await detectAgents()).find((item) => item.provider === 'codex' && item.available)
      : undefined
  workspaceService({
    planner: codex?.executable ? codexPlanner(codex.executable) : undefined,
    local,
    file,
    objects: configuredObjects(env),
    media,
    accounts: local ? {} : JSON.parse(env.WORKSPACE_ACCOUNTS ?? '{}'),
    publicDir: resolve('dist/workspace/public'),
    secure: !local && env.WORKSPACE_HTTPS === '1',
  }).listen(port, host, () => console.log('工作台已启动 http://' + host + ':' + port))
}
void start().catch(() => {
  console.error('工作台启动失败，请检查工作区与媒体服务配置')
  process.exitCode = 1
})
