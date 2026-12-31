import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, relative } from 'node:path'
import { execFile } from 'node:child_process'
import type { MediaState, ProjectJob } from '@core/media'
import { manuscript, speakersIn, srt, type TranscriptFiles } from '@core/transcript'
import { binary, runBinary } from './ffmpeg'
import { MediaError, scopedFile, within, writeExclusive } from './files'
import type { GenerationProvider } from './providers/contracts'

const longest = 12 * 3600
const together = 2
// The containers and recordings people have, read from this disk only.
const input = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,aac,flac,ogg,avi']

interface Run {
  id: string
  cwd: string
  name: string
  createdAt: number
  state: Extract<MediaState, 'running' | 'succeeded' | 'failed'>
  phase: string
  files?: TranscriptFiles
  error?: MediaError
  /** An agent asks again until it is told how this ended. */
  told?: boolean
  done: Promise<void>
}
export type TranscriptState = { state: 'running'; phase: string } | ({ state: 'succeeded' } & TranscriptFiles)

interface Host {
  provider(): GenerationProvider
  signal: AbortSignal
  changed(cwd: string, path: string): void
}

/** Turns recordings and videos into a manuscript and subtitles beside them. The same file is not paid for twice while the app runs. */
export class Transcripts {
  private runs = new Map<string, Run>()
  constructor(private host: Host) {}
  get active() { return [...this.runs.values()].some(run => run.state === 'running') }

  /** For the interface: waits for the end. */
  async finish(cwd: string, path: string, speakers: boolean): Promise<TranscriptFiles> {
    const run = await this.start(cwd, path, speakers, run => run.state === 'failed')
    await run.done
    run.told = true
    if (run.files) return run.files
    throw run.error!
  }
  /** For an agent, whose calls may not take long: asked again, it goes on waiting for the same work. */
  async ask(cwd: string, path: string, speakers: boolean, seconds: number): Promise<TranscriptState> {
    const run = await this.start(cwd, path, speakers, run => run.state === 'failed' && !!run.told)
    let timer: NodeJS.Timeout | undefined
    await Promise.race([run.done, new Promise(resolve => { timer = setTimeout(resolve, seconds * 1000) })]).finally(() => clearTimeout(timer))
    if (run.state === 'running') return { state: 'running', phase: run.phase }
    run.told = true
    if (run.files) return { state: 'succeeded', ...run.files }
    throw run.error!
  }
  jobs(root: string): ProjectJob[] {
    return [...this.runs.values()].filter(run => within(root, run.cwd)).map(({ id, cwd, name, createdAt, state, phase, files, error }) => ({
      id, kind: 'audio', name, createdAt, state, phase: error?.message ?? phase, resume: false,
      outputPath: files && join(cwd, files.transcript),
    }))
  }

  private async start(cwd: string, path: string, speakers: boolean, again: (run: Run) => boolean) {
    const file = await scopedFile(cwd, path), stat = await fs.stat(file)
    if (!stat.isFile()) throw new MediaError('请选择一份录音或视频')
    const key = JSON.stringify([file, stat.mtimeMs, stat.size, speakers])
    const kept = this.runs.get(key)
    const gone = !!kept?.files && !await fs.access(join(cwd, kept.files.transcript)).then(() => true, () => false)
    // Nothing is awaited between looking and reserving, so two clicks are one job.
    const known = this.runs.get(key)
    if (known && !(known === kept && gone) && !again(known)) return known
    if (this.host.signal.aborted) throw new MediaError('客户端正在关闭')
    if ([...this.runs.values()].filter(run => run.state === 'running').length >= together) throw new MediaError('已有两份录音正在转文字，请等待完成')
    const run: Run = { id: randomUUID(), cwd, name: basename(file), createdAt: Date.now(), state: 'running', phase: '正在准备录音', done: Promise.resolve() }
    this.runs.delete(key)
    this.runs.set(key, run)
    run.done = this.work(run, file, speakers).then(files => {
      run.files = files
      run.state = 'succeeded'
      run.phase = '文字稿已保存'
    }, error => {
      run.state = 'failed'
      run.phase = '转文字未完成'
      run.error = error instanceof MediaError ? error : new MediaError('转文字没有完成，请重试')
    }).finally(() => this.host.changed(cwd, relative(cwd, file)))
    this.host.changed(cwd, relative(cwd, file))
    return run
  }

  private async work(run: Run, file: string, speakers: boolean): Promise<TranscriptFiles> {
    const provider = this.host.provider()
    await provider.ready?.()
    if (!provider.transcribe) throw new MediaError('语音转文字需要使用生成服务，请登录唐伯虎账号或配置服务地址')
    if (!provider.capabilities().transcript) throw new MediaError('当前生成服务还没有开启语音转文字')
    const temp = await fs.mkdtemp(join(tmpdir(), 'bohu-transcript-'))
    try {
      const recording = join(temp, 'recording.m4a')
      const seconds = await extract(file, recording, this.host.signal)
      const transcript = await provider.transcribe(recording, { seconds: Math.ceil(seconds), speakers }, phase => { run.phase = phase })
      if (!transcript.sentences.some(s => s.text.trim())) throw new MediaError('这段录音里没有听到说话声')
      const title = basename(file, extname(file))
      const saved = await save(run.cwd, join(dirname(file), title + '-文字稿'), { '.md': manuscript(title, transcript), '.srt': srt(transcript) })
      return { transcript: saved['.md'], subtitles: saved['.srt'], speechSeconds: transcript.speechSeconds, speakers: speakersIn(transcript).length }
    } finally { await fs.rm(temp, { recursive: true, force: true }).catch(() => {}) }
  }
}

/** Only the sound leaves this computer, small and in one channel: about 20 MB an hour, and one channel is paid for once. */
export async function extract(file: string, target: string, signal: AbortSignal) {
  const [ffmpeg, ffprobe] = await Promise.all([binary('ffmpeg'), binary('ffprobe')])
  const before = await probe(ffprobe, file)
  if (!before.sound) throw new MediaError('这个文件里没有声音')
  if (before.seconds > longest) throw new MediaError('录音超过 12 小时，请先分段')
  // first_pts keeps the times of a video whose sound starts late.
  await runBinary(ffmpeg, ['-nostdin', '-v', 'error', '-n', ...input, '-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '-1',
    '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', '16000', '-c:a', 'aac', '-b:a', '48k', '-t', String(longest), target], signal, 30 * 60_000)
  const { seconds } = await probe(ffprobe, target)
  if (!(seconds > 0)) throw new MediaError('无法读取这份录音，请检查文件')
  return seconds
}

function probe(ffprobe: string, file: string) {
  return new Promise<{ sound: boolean; seconds: number }>((done, reject) => {
    execFile(ffprobe, ['-v', 'error', ...input, '-select_streams', 'a:0', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', file],
      { timeout: 30_000, maxBuffer: 64 * 1024, windowsHide: true }, (error, out) => {
        try {
          if (error) throw error
          const data = JSON.parse(out)
          done({ sound: !!data.streams?.length, seconds: Number(data.format?.duration) || 0 })
        } catch { reject(new MediaError('无法读取这份录音，请检查文件')) }
      })
  })
}

/** Both files take the same free name, and nothing there is overwritten. */
async function save<K extends string>(root: string, stem: string, texts: Record<K, string>) {
  const endings = Object.keys(texts) as K[]
  for (let n = 1; ; n++) {
    const base = stem + (n > 1 ? ' ' + n : '')
    const taken = await Promise.all(endings.map(ending => fs.lstat(base + ending).then(() => true, () => false)))
    if (taken.some(Boolean)) continue
    for (const ending of endings) await writeExclusive(root, base + ending, Buffer.from(texts[ending]))
    return Object.fromEntries(endings.map(ending => [ending, relative(root, base + ending)])) as Record<K, string>
  }
}
