// npm run editor:build. The editor in plugins/cut is FreeCut with the changes in vendor/freecut. Its sources are not kept
// here: they are fetched at one exact commit, built once and reused until either of the two changes.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url)), changes = join(root, 'vendor/freecut'), cache = join(root, '.cache/editor')
const { repository, commit } = JSON.parse(readFileSync(join(changes, 'upstream.json'), 'utf8'))
// Not inside node_modules, where npm would install into the project around it.
const hash = createHash('sha256').update(commit)
// Line endings depend on the system that checked them out.
for (const file of [...readdirSync(changes).sort().map((f) => join(changes, f)), fileURLToPath(import.meta.url)]) hash.update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'))
const built = join(cache, 'built-' + hash.digest('hex').slice(0, 16)), source = join(cache, 'freecut-' + commit.slice(0, 12))

const run = (command, args, options = {}) => execFileSync(command, args, { stdio: ['ignore', 'ignore', 'inherit'], ...options })
function fetchSource() {
  if (existsSync(join(source, '.ready'))) return
  rmSync(source, { recursive: true, force: true })
  mkdirSync(source, { recursive: true })
  console.log('下载 FreeCut ' + commit.slice(0, 12))
  run('git', ['init', '-q'], { cwd: source })
  run('git', ['-c', 'core.autocrlf=false', 'fetch', '-q', '--depth', '1', repository, commit], { cwd: source })
  run('git', ['-c', 'core.autocrlf=false', '-c', 'advice.detachedHead=false', 'checkout', '-q', commit], { cwd: source })
  // The lock file names every package with its checksum. None of them runs anything while it is installed.
  // A script started by npm tells it to work in this project. That must not reach the editor's own installation.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^npm_(config_(local_)?prefix$|package_|lifecycle_|command$)/i.test(name)))
  const npm = process.env.npm_execpath, args = ['ci', '--prefix', source, '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error']
  if (npm) run(process.execPath, [npm, ...args], { cwd: source, env })
  else run(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: source, env, shell: process.platform === 'win32' })
  if (!existsSync(join(source, 'node_modules/vite-plus'))) throw Error('剪辑器的依赖没有装好')
  writeFileSync(join(source, '.ready'), '')
}
/** @param keep leaves the sources in place for the next change. They take more than a gigabyte. */
function buildEditor(keep = false) {
  if (existsSync(join(built, 'index.html'))) return
  fetchSource()
  console.log('构建剪辑器')
  rmSync(join(source, 'bohu'), { recursive: true, force: true })
  cpSync(changes, join(source, 'bohu'), { recursive: true })
  cpSync(join(changes, 'index.html'), join(source, 'index.html'))
  const out = join(cache, 'building')
  rmSync(out, { recursive: true, force: true })
  const { bin } = JSON.parse(readFileSync(join(source, 'node_modules/vite-plus/package.json'), 'utf8'))
  try { execFileSync(process.execPath, [join(source, 'node_modules/vite-plus', bin.vp), 'build', '--config', 'bohu/vite.config.ts'], { cwd: source, env: { ...process.env, OUT: out }, stdio: 'pipe' }) }
  catch (error) { throw Error('剪辑器构建失败\n' + String(error.stderr) + String(error.stdout).slice(-4000)) }
  rmSync(built, { recursive: true, force: true })
  renameSync(out, built)
  for (const old of readdirSync(cache)) if (/^(built|freecut)-/.test(old) && ![built, source].includes(join(cache, old))) rmSync(join(cache, old), { recursive: true, force: true })
  if (!keep) rmSync(source, { recursive: true, force: true })
}

/**
 * Copies the plugins and skills that come with the application, with the editor inside.
 * @param required false while developing: without a connection everything but the editor still works
 */
export function copyPlugins(to, required = true) {
  rmSync(to, { recursive: true, force: true })
  cpSync(join(root, 'plugins'), to, { recursive: true })
  // The skills that can be installed are folders of the same kind and stay beside them.
  const skills = join(to, '../skills')
  rmSync(skills, { recursive: true, force: true })
  cpSync(join(root, 'skills'), skills, { recursive: true })
  try { buildEditor() } catch (error) {
    if (required) throw error
    return console.warn('剪辑器没有构建，其他功能不受影响：' + error.message)
  }
  cpSync(built, join(to, 'cut/ui'), { recursive: true })
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2]) copyPlugins(resolve(process.argv[2])); else buildEditor(true)
}
