// Repackages upstream FFmpeg builds for the runtime folder: only ffmpeg and ffprobe, the GPL text and where the source is.
//   node scripts/release/ffmpeg-package.mjs <downloads> <output>
// <downloads> holds the upstream files listed below, checked against their published digests.
// The output .tgz files are what src/main/runtime/catalog.ts pins and runtime:publish uploads.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const version = '9.1'
const builds = {
  'darwin-arm64': {
    from: 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/',
    files: {
      'ffmpeg.zip': '1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1',
      'ffprobe.zip': '6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd',
    },
    script: 'https://git.martin-riedl.de/ffmpeg/build-script',
    programs: ['ffmpeg', 'ffprobe'],
  },
  'win32-x64': {
    from: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/',
    files: { 'ffmpeg-n9.1-latest-win64-gpl-9.1.zip': '85564af061b9ef766b70ce31979b35e90de47dbfb606c7dea257b81f99e266bf' },
    script: 'https://github.com/BtbN/FFmpeg-Builds',
    programs: ['ffmpeg.exe', 'ffprobe.exe'],
  },
}

const [input, output] = process.argv.slice(2).map(p => resolve(p))
if (!input || !output) throw Error('Usage: ffmpeg-package.mjs <downloads> <output>')
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const license = join(input, 'LICENSE.txt')
mkdirSync(output, { recursive: true })

for (const [platform, build] of Object.entries(builds)) {
  for (const [name, digest] of Object.entries(build.files))
    if (sha256(join(input, name)) !== digest) throw Error(name + ' does not match its published digest')
  const work = mkdtempSync(join(tmpdir(), 'bohu-ffmpeg-'))
  try {
    const unpacked = join(work, 'unpacked'), top = join(work, 'ffmpeg-' + version), bin = join(top, 'bin')
    mkdirSync(bin, { recursive: true })
    for (const name of Object.keys(build.files)) execFileSync('unzip', ['-q', '-o', join(input, name), '-d', unpacked])
    for (const program of build.programs) {
      const found = execFileSync('find', [unpacked, '-type', 'f', '-name', program], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
      if (found.length !== 1) throw Error('Expected one ' + program + ' in ' + platform)
      copyFileSync(found[0], join(bin, program))
      chmodSync(join(bin, program), 0o755)
    }
    copyFileSync(license, join(top, 'LICENSE.txt'))
    writeFileSync(join(top, 'SOURCE.txt'), [
      'FFmpeg ' + version + ' (' + platform + '), GPL version 3 build including libx264, libx265 and libass.',
      'Distributed unchanged with 唐伯虎 (Bohu) as separate programs: ffmpeg and ffprobe. See LICENSE.txt.',
      '',
      'Built by: ' + build.from,
      ...Object.entries(build.files).map(([name, digest]) => '  ' + name + '  sha256 ' + digest),
      'Build scripts, with the exact library versions: ' + build.script,
      'FFmpeg source: https://ffmpeg.org/releases/ffmpeg-' + version + '.tar.xz',
      '',
      'The complete corresponding source of these programs is available on request for three years, at no more than the cost of providing it.',
      '',
    ].join('\n'))
    const file = join(output, 'ffmpeg-' + version + '-' + platform + '.tgz')
    rmSync(file, { force: true })
    execFileSync('tar', ['--format', 'ustar', '-czf', file, '-C', work, 'ffmpeg-' + version], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
    console.log(platform, file, readFileSync(file).length, sha256(file))
  } finally { rmSync(work, { recursive: true, force: true }) }
}
