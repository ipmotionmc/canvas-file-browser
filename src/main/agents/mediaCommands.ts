import { constants, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { cliEnvironment, executablePaths } from './discovery'

// Some edits require custom shell filters outside media_assemble. Limit the
// encoder process itself, never the host, the whole CLI, or an existing PID.
// /bin/sh uses 512-byte blocks in POSIX mode. Explicit -fs is the caller's cap.
const guard = (blocks: number, encoder: string) => `#!/bin/sh
audio=0
bounded=0
input=0
for arg do
  if [ "$input" = 1 ]; then input=0; continue; fi
  case "$arg" in
    -i) input=1 ;;
    -fs) bounded=1 ;;
    *.[Ww][Aa][Vv]|*.[Pp][Cc][Mm]|*.[Aa][Ii][Ff]|*.[Aa][Ii][Ff][Ff]|*.f32le|*.s16le) audio=1 ;;
  esac
done
if [ "$audio" = 1 ] && [ "$bounded" = 0 ]; then
  limit=$(ulimit -f)
  if [ "$limit" = unlimited ] || [ "$limit" -gt ${blocks} ]; then
    ulimit -f ${blocks} || exit 1
  fi
fi
exec '${encoder.replaceAll("'", "'\\''")}' "$@"
`

/** Scope the launcher to one CLI invocation, including SDK child processes.
 * Absolute ffmpeg invocations and shells replacing PATH can bypass this helper.
 * The explicit environment variable also works when a login shell reorders PATH. */
export async function withMediaCommands<T>(
  executable: string,
  run: (env: NodeJS.ProcessEnv) => Promise<T>,
  blocks = 524288
) {
  const env = cliEnvironment(executable, await executablePaths())
  delete env.CANVAS_FFMPEG
  delete env.CANVAS_ENCODER_PATH
  if (process.platform === 'win32') return run(env)
  let encoder: string | undefined
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const candidate = join(dir, 'ffmpeg')
    if (
      await fs.access(candidate, constants.X_OK).then(
        () => true,
        () => false
      )
    ) {
      encoder = candidate
      break
    }
  }
  if (!encoder) return run(env)
  if (!Number.isSafeInteger(blocks) || blocks <= 0) throw Error('音频文件上限无效')
  const dir = await fs.mkdtemp(join(tmpdir(), 'canvas-mix-'))
  try {
    const path = join(dir, 'ffmpeg')
    await fs.writeFile(path, guard(blocks, encoder), { mode: 0o700, flag: 'wx' })
    env.CANVAS_FFMPEG = path
    env.PATH = dir + delimiter + env.PATH
    return await run(env)
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
