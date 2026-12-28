import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { accessSync, constants, promises as fs } from 'node:fs'
import { installedProgram, runtimePreferred } from '../runtime/service'
import { MediaError } from './files'

export type Binary = 'ffprobe' | 'ffmpeg'
export const inputPolicy = [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,png_pipe',
]
/** The person's own copy: the usual install folders on macOS, PATH on Windows. */
export function systemBinary(name: Binary) {
  const dirs =
    process.platform === 'win32'
      ? (process.env.PATH ?? '').split(';').filter(isAbsolute)
      : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
  for (const dir of dirs) {
    const file = join(dir, name + (process.platform === 'win32' ? '.exe' : ''))
    try { accessSync(file, constants.X_OK); return file } catch { /* Next folder. */ }
  }
}

export async function binary(name: Binary) {
  const key = 'CANVAS_MEDIA_' + name.toUpperCase()
  const override = process.env[key]
  if (override && !isAbsolute(override)) throw new MediaError(key + ' 必须是绝对路径')
  if (override) {
    if (await fs.access(override, constants.X_OK).then(() => true, () => false)) return override
    throw new MediaError('未找到 ' + name + '，请检查 ' + key)
  }
  // The copy this app installed is used when chosen, or when the person has none.
  const own = systemBinary(name), installed = installedProgram('ffmpeg', name)
  const file = runtimePreferred('ffmpeg') ? installed ?? own : own ?? installed
  if (file) return file
  throw new MediaError('未找到 ' + name + '，可在「设置 → 视频工具」一键安装 FFmpeg')
}

export function runBinary(
  file: string,
  args: string[],
  signal: AbortSignal,
  timeout: number,
  progress?: (seconds: number) => void
) {
  signal.throwIfAborted()
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        windowsHide: true,
        env: { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin' },
        timeout,
        killSignal: 'SIGKILL',
        maxBuffer: 512 * 1024,
      },
      (err, stdout) => {
        signal.removeEventListener('abort', cancel)
        if (signal.aborted) return reject(new MediaError('合成已停止'))
        if (err)
          return reject(
            new MediaError(
              child.killed ? '媒体处理超时或超出限制' : '无法处理素材，请检查文件格式和 FFmpeg 编码支持'
            )
          )
        resolve(stdout)
      }
    )
    const cancel = () => child.kill('SIGKILL')
    signal.addEventListener('abort', cancel, { once: true })
    if (progress)
      child.stdout?.on('data', (chunk: string) => {
        const elapsed = String(chunk).match(/out_time_us=(\d+)/)
        if (elapsed) progress(Number(elapsed[1]) / 1000000)
      })
  })
}
