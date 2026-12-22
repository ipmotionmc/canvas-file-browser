import { spawn } from 'node:child_process'
import { access, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

const { BOHU_FFMPEG: ffmpeg, BOHU_FFPROBE: ffprobe } = process.env

function run(command, args, { signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], signal })
    let out = '', error = ''
    child.stdout.setEncoding('utf8').on('data', (text) => { if (onLine) text.split('\n').forEach(onLine); else out += text })
    child.stderr.setEncoding('utf8').on('data', (text) => { error = (error + text).slice(-2000) })
    child.on('error', reject)
    child.on('exit', (code) => code === 0 ? resolve(out) : reject(Error(error.trim().split('\n').at(-1) || '处理失败')))
  })
}
const exists = (path) => access(path).then(() => true, () => false)

export default {
  methods: {
    /** Lengths and sizes for the media list. Files that cannot be read come back without a length. */
    async probe({ files }, { target, project }) {
      if (!ffprobe) throw Error('没有找到 FFprobe，请先安装 FFmpeg')
      const result = {}
      await Promise.all(files.slice(0, 200).map(async (file) => {
        try {
          const info = JSON.parse(await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', locate(file, target, project)]))
          const video = info.streams.find((s) => s.codec_type === 'video')
          result[file] = { duration: Number(info.format?.duration) || 0, width: video?.width, height: video?.height, sound: info.streams.some((s) => s.codec_type === 'audio') }
        } catch { result[file] = { duration: 0 } }
      }))
      return result
    },
    async export({ clips, width, height, fps }, { target, project, emit, signal }) {
      if (!ffmpeg) throw Error('没有找到 FFmpeg，请先安装')
      if (!clips.length) throw Error('时间线是空的')
      const info = await this.probe({ files: [...new Set(clips.map((c) => c.src))] }, { target, project })
      const inputs = [], filters = [], joined = []
      let total = 0, index = 0
      for (const [i, clip] of clips.entries()) {
        const length = clip.out - clip.in, path = locate(clip.src, target, project)
        if (!(length > 0)) throw Error('第 ' + (i + 1) + ' 段的长度无效')
        if (!await exists(path)) throw Error('找不到素材：' + clip.src.replace('project:', ''))
        total += length
        inputs.push(...(clip.type === 'image' ? ['-loop', '1', '-t', String(length), '-i', path] : ['-ss', String(clip.in), '-t', String(length), '-i', path]))
        const video = index++
        let audio = video
        if (clip.type === 'image' || !info[clip.src].sound) { inputs.push('-f', 'lavfi', '-t', String(length), '-i', 'anullsrc=r=48000:cl=stereo'); audio = index++ }
        filters.push(`[${video}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p,setpts=PTS-STARTPTS[v${i}]`,
          `[${audio}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:${length},asetpts=PTS-STARTPTS[a${i}]`)
        joined.push(`[v${i}][a${i}]`)
      }
      let name = '成片.mp4'
      for (let n = 2; await exists(join(target, name)); n++) name = `成片 ${n}.mp4`
      const temporary = join(target, '.' + name + '.part.mp4')
      try {
        await run(ffmpeg, ['-v', 'error', '-y', '-nostdin', ...inputs, '-filter_complex', filters.join(';') + ';' + joined.join('') + `concat=n=${clips.length}:v=1:a=1[v][a]`,
          '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-progress', 'pipe:1', temporary],
        { signal, onLine: (line) => { const at = /^out_time_us=(\d+)/.exec(line); if (at) emit('progress', Math.min(1, at[1] / 1e6 / total)) } })
        await rename(temporary, join(target, name))
      } finally { await rm(temporary, { force: true }) }
      return { name, seconds: total }
    },
  },
}
function locate(src, target, project) {
  const shared = src.startsWith('project:'), parts = (shared ? src.slice(8) : src).split('/')
  if (parts.some((p) => !p || p.startsWith('.'))) throw Error('素材路径无效')
  return join(shared ? project : target, ...parts)
}
