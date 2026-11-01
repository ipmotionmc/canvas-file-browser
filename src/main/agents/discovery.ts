import { constants, promises as fs } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { execFile } from 'node:child_process'
import type { AgentInstallation, AgentProvider } from '@core/agent'

/** Finder-launched Electron doesn't inherit nvm's PATH. Discover, never source shell profiles. */
export async function executablePaths(): Promise<string[]> {
  const home = homedir()
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  dirs.push(join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin')
  for (const root of [join(home, '.nvm/versions/node'), join(home, '.local/share/fnm/node-versions')]) {
    try {
      const versions = (await fs.readdir(root)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      dirs.push(...versions.map(v => join(root, v, root.includes('fnm') ? 'installation/bin' : 'bin')))
    } catch { /* Optional installation manager. */ }
  }
  return [...new Set(dirs)]
}

export function cliEnvironment(executable: string, paths: string[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [dirname(executable), ...paths].join(delimiter) }
  // Never start a CLI using Electron as Node or attach it to the host's active conversation.
  for (const key of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'NODE_OPTIONS', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_THREAD_ID']) delete env[key]
  // Generation credentials belong to the host, never to an agent subprocess.
  for (const key of Object.keys(env)) if (/^(CANVAS_MEDIA_|GEN_|R2|VOLCENGINE_|AWS_|PPIO_|NOVITA_|ARK_|SEEDANCE_)/i.test(key) || /^(Gen[A-Z].*Api|VolcengineAsset)/.test(key)) delete env[key]
  return env
}

export async function detectAgents(): Promise<AgentInstallation[]> {
  const paths = await executablePaths()
  return Promise.all((['codex', 'claude'] as AgentProvider[]).map(async provider => {
    for (const dir of paths) {
      const executable = join(dir, provider + (process.platform === 'win32' ? '.cmd' : ''))
      try { await fs.access(executable, constants.X_OK) } catch { continue }
      try {
        const version = await new Promise<string>((resolve, reject) => execFile(executable, ['--version'], {
          env: cliEnvironment(executable, paths), cwd: homedir(), timeout: 6000, maxBuffer: 64 * 1024,
        }, (error, stdout) => error ? reject(error) : resolve(stdout.trim().split('\n')[0])))
        return { provider, executable, available: true, version }
      } catch (error) { return { provider, executable, available: false, error: String(error) } }
    }
    return { provider, available: false, error: `未找到 ${provider}，请先安装并在终端登录。` }
  }))
}
