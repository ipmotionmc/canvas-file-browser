import type { RuntimeTool } from '@core/runtime'

// Every package is OpenAI's own npm platform package, hosted unchanged on our CDN so it downloads quickly
// in China. Its digest is the one GitHub publishes for the release; the app ships it, so no download can
// change what runs. Updating Codex means uploading the next packages and changing this file.
export const runtimeOrigin = 'https://oss.zqyd.setbug.com/bohu/runtime/'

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

export const catalog: Record<RuntimeTool, RuntimeRelease> = {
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
}

export const platformKey = (platform: string = process.platform, arch: string = process.arch) => platform + '-' + arch
export const packageFor = (tool: RuntimeTool, key = platformKey()) => catalog[tool].packages[key]
