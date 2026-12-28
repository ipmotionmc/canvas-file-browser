import { verify } from 'node:crypto'
import { RUNTIME_TOOLS, type RuntimeTool } from '@core/runtime'

// Every package is hosted unchanged (Codex) or repackaged with its license (FFmpeg) on our CDN, so it downloads
// quickly in China. Which version of each tool to use is a signed manifest, independent of the app's own releases:
// the app ships the manifest below and reads newer ones from the CDN (runtime/manifest.json), signed with the
// release key. A manifest only replaces another with a higher serial. Updating a tool means changing this file,
// raising the serial and running npm run runtime:publish; installed copies upgrade themselves.
export const runtimeOrigin = 'https://oss.zqyd.setbug.com/bohu/runtime/'
export const manifestName = 'manifest.json'

export interface RuntimePackage {
  /** Path under runtimeOrigin. */
  file: string
  size: number
  sha256: string
  /** Only entries under this folder of the archive are kept, without the folder itself. */
  root: string
  /** The program, relative to the installed folder. */
  entry: string
  /** Arguments that make it print its version, run once to finish installing. */
  check?: string[]
}
export interface RuntimeRelease { version: string; packages: Partial<Record<string, RuntimePackage>> }
export interface RuntimeManifest { kind: 'bohu-runtime'; serial: number; tools: Record<RuntimeTool, RuntimeRelease> }

export const builtin: RuntimeManifest = {
  kind: 'bohu-runtime',
  serial: 1,
  tools: {
    codex: {
      version: '0.180.0',
      packages: {
        'darwin-arm64': {
          file: 'codex/0.180.0/codex-npm-darwin-arm64-0.180.0.tgz', size: 147801584,
          sha256: 'd1aceda1320d5ef95be559d97745e5d3c9034989377f0840efa3bd6b3c5c0e94',
          root: 'package/vendor/aarch64-apple-darwin/', entry: 'bin/codex',
        },
        'win32-x64': {
          file: 'codex/0.180.0/codex-npm-win32-x64-0.180.0.tgz', size: 173135347,
          sha256: 'a268036769577a16341c3adfa83671ad659d18e955f8293ef803ef8ada7774ed',
          root: 'package/vendor/x86_64-pc-windows-msvc/', entry: 'bin/codex.exe',
        },
      },
    },
    // GPL builds with libx264 and libass, which the editor, plugins and agents' commands use, repackaged by
    // scripts/release/ffmpeg-package.mjs with only ffmpeg, ffprobe, LICENSE.txt and SOURCE.txt (upstream and digests).
    ffmpeg: {
      version: '9.1',
      packages: {
        'darwin-arm64': {
          file: 'ffmpeg/9.1/ffmpeg-9.1-darwin-arm64.tgz', size: 57243508,
          sha256: '24b722c7b5175c571d8bab22dc50726e8e9c016c56e4a96b2d6a9dcc0971895a',
          root: 'ffmpeg-9.1/', entry: 'bin/ffmpeg', check: ['-hide_banner', '-version'],
        },
        'win32-x64': {
          file: 'ffmpeg/9.1/ffmpeg-9.1-win32-x64.tgz', size: 135625291,
          sha256: 'aea0d677005918e28273ab33dc4d3e6f042460b9c60c996d69d499b1487aed83',
          root: 'ffmpeg-9.1/', entry: 'bin/ffmpeg.exe', check: ['-hide_banner', '-version'],
        },
      },
    },
  },
}

const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/
const PLATFORM = /^(darwin|win32|linux)-(arm64|x64)$/
const SAFE_PATH = /^[\w.+-]+(\/[\w.+-]+)*$/
const ARGUMENT = /^-{1,2}[a-z][\w-]{0,30}$/

/** A manifest from anywhere but this file, checked field by field: paths stay inside their folders, numbers are sane. */
export function parseManifest(value: unknown): RuntimeManifest {
  const fail = (what: string): never => { throw Error('Invalid runtime manifest: ' + what) }
  const m = value as RuntimeManifest
  if (!m || typeof m !== 'object' || m.kind !== 'bohu-runtime') fail('kind')
  if (!Number.isSafeInteger(m.serial) || m.serial < 1) fail('serial')
  if (!m.tools || typeof m.tools !== 'object') fail('tools')
  for (const tool of RUNTIME_TOOLS) {
    const release = m.tools[tool]
    if (!release || typeof release.version !== 'string' || !VERSION.test(release.version) || !release.packages || typeof release.packages !== 'object') fail(tool)
    for (const [key, pkg] of Object.entries(release.packages)) {
      if (!PLATFORM.test(key) || !pkg) fail(tool + ' platform')
      const p = pkg as RuntimePackage
      const inside = (path: unknown, prefix = '') => typeof path === 'string' && SAFE_PATH.test(path) && !path.split('/').includes('..') && path.startsWith(prefix)
      if (!inside(p.file, tool + '/' + release.version + '/')) fail(tool + ' file')
      if (!Number.isSafeInteger(p.size) || p.size < 1 || p.size > 2 ** 30) fail(tool + ' size')
      if (typeof p.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(p.sha256)) fail(tool + ' digest')
      if (typeof p.root !== 'string' || !p.root.endsWith('/') || !inside(p.root.slice(0, -1))) fail(tool + ' root')
      if (!inside(p.entry, 'bin/')) fail(tool + ' entry')
      if (p.check !== undefined && (!Array.isArray(p.check) || p.check.length > 4 || !p.check.every(a => typeof a === 'string' && ARGUMENT.test(a)))) fail(tool + ' check')
    }
  }
  return m
}

/** A signed manifest from the CDN: the signature covers everything else in it. */
export function verifyManifest(value: unknown, publicKey: string): RuntimeManifest {
  if (!value || typeof value !== 'object') throw Error('Missing runtime manifest')
  const { signature, ...rest } = value as RuntimeManifest & { signature?: string }
  if (typeof signature !== 'string' || !verify(null, Buffer.from(JSON.stringify(rest)), publicKey, Buffer.from(signature, 'base64')))
    throw Error('Invalid runtime manifest signature')
  return parseManifest(rest)
}

let active: RuntimeManifest = builtin
/** The manifest in use: the newest one seen, by serial. */
export const currentManifest = () => active
/** Takes a newer manifest; an older or equal one is ignored. Says whether it was taken. */
export function useManifest(manifest: RuntimeManifest) {
  if (manifest.serial <= active.serial) return false
  active = manifest
  return true
}
/** For tests: back to the manifest the app ships. */
export function resetManifest() { active = builtin }
export const releaseOf = (tool: RuntimeTool) => active.tools[tool]

export const platformKey = (platform: string = process.platform, arch: string = process.arch) => platform + '-' + arch
export const packageFor = (tool: RuntimeTool, key = platformKey()) => releaseOf(tool).packages[key]
