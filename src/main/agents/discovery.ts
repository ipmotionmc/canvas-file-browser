import { constants, promises as fs } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import spawn from 'cross-spawn'
import type { AgentInstallation, AgentProvider } from '@core/agent'
import { installedExecutable, runtimePreferred } from '../runtime/service'

/** Finder-launched Electron doesn't inherit nvm's PATH. Discover, never source shell profiles. */
export async function executablePaths(): Promise<string[]> {
  return withRuntimeTools(await searchPaths())
}

/** Agents find the FFmpeg this app installed on PATH: first when chosen, otherwise after the person's own. */
export function withRuntimeTools(dirs: string[]) {
  const ffmpeg = installedExecutable('ffmpeg')
  if (!ffmpeg) return dirs
  const bin = dirname(ffmpeg)
  return runtimePreferred('ffmpeg') ? [bin, ...dirs.filter(d => d !== bin)] : [...dirs.filter(d => d !== bin), bin]
}

async function searchPaths(): Promise<string[]> {
  const home = homedir()
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  if (process.platform === 'win32') {
    dirs.push(join(home, '.local/bin'), join(process.env.APPDATA || join(home, 'AppData/Roaming'), 'npm'))
    return [...new Set(dirs)]
  }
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

// Preserve PATH priority among user installations. On macOS compare the first
// working installation with the CLI shipped by the desktop app as well.
export function chooseCodex(local: AgentInstallation, bundled: AgentInstallation): AgentInstallation {
  if (!bundled.available) return local
  if (!local.available) return bundled
  const parts = (v?: string) => v?.match(/\b(\d+)\.(\d+)\.(\d+)\b/)?.slice(1).map(Number)
  const a = parts(local.version), b = parts(bundled.version)
  if (!a || !b) return local
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i] ? local : bundled
  return local
}

export async function findAgent(provider: AgentProvider, paths: string[], candidates: string[]): Promise<AgentInstallation> {
  let failed: AgentInstallation | undefined
  for (const executable of new Set(candidates)) {
    try { await fs.access(executable, constants.X_OK) } catch { continue }
    try {
      const version = await new Promise<string>((resolve, reject) => {
        const child = spawn(executable, ['--version'], {
          env: cliEnvironment(executable, paths), cwd: homedir(), timeout: 6000, windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        })
        let output = ''
        child.stdout!.setEncoding('utf8').on('data', chunk => {
          output += chunk
          if (output.length > 65536) child.kill()
        })
        child.once('error', reject)
        child.once('close', code => code === 0 ? resolve(output.trim().split(/\r?\n/)[0]) : reject(Error('CLI version probe failed')))
      })
      return { provider, executable, available: true, version }
    } catch (error) { failed ??= { provider, executable, available: false, error: String(error) } }
  }
  return failed ?? { provider, available: false, error: `未找到 ${provider}，请先安装并在终端登录。` }
}

export async function detectAgents(): Promise<AgentInstallation[]> {
  const paths = await executablePaths()
  const bundled = process.platform === 'darwin'
    ? ['/Applications', join(homedir(), 'Applications')].flatMap(dir => [
        join(dir, 'ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'),
        join(dir, 'Codex.app/Contents/Resources/codex'),
      ])
    : []
  const candidates = (name: string) => paths.flatMap(dir => process.platform === 'win32'
    ? [join(dir, name + '.exe'), join(dir, name + '.cmd')] : [join(dir, name)])
  const [local, desktop, claude] = await Promise.all([
    findAgent('codex', paths, candidates('codex').filter(path => !bundled.includes(path))),
    findAgent('codex', paths, bundled),
    findAgent('claude', paths, candidates('claude')),
  ])
  // The person's own Codex comes first, unless they chose the copy this app installed. That copy is also used when theirs does not work.
  let codex = chooseCodex(local, desktop)
  const runtime = installedExecutable('codex')
  if (runtime && (runtimePreferred('codex') || !codex.available)) {
    const installed = await findAgent('codex', paths, [runtime])
    if (installed.available) codex = installed
  }
  return [codex, claude]
}
