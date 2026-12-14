import { z } from 'zod'

const path = z.string().min(1).max(1000).describe('Local file relative to session directory')
const volume = z.number().min(0).max(2)
const seconds = z.number().min(0).max(3600)
export const assemblySchema = z.strictObject({
  outputPath: path.regex(/\.mp4$/i),
  checkOnly: z.boolean().describe('true validates assets and timing without writing any file'),
  aspectRatio: z.enum(['9:16', '16:9', '1:1']),
  clips: z
    .array(
      z.strictObject({
        path,
        durationSeconds: z.number().min(0.1).max(300),
        trimStart: seconds.optional().describe('Seconds into source video, default 0'),
        originalVolume: volume.optional().describe('Multiplier for source sound, 0 mutes, default 1'),
        overlay: z
          .strictObject({
            path: path.describe('Existing transparent PNG scaled to full width at bottom'),
            startSeconds: seconds,
            endSeconds: seconds,
          })
          .optional(),
      })
    )
    .min(1)
    .max(24),
  audio: z
    .array(
      z.strictObject({
        path,
        startSeconds: seconds.describe('Start time on final timeline'),
        volume: volume.optional(),
      })
    )
    .max(32)
    .optional(),
})
export type AssemblyPlan = z.infer<typeof assemblySchema>
export const sizes = { '9:16': [720, 1280], '16:9': [1280, 720], '1:1': [720, 720] } as const
export const fps = 24
export type InputInfo = { duration: number; audio: boolean; video: boolean }

// Only validated numbers and generated stream indexes go into the filter
// graph. File names are separate argv entries, never filter expressions.
export function buildTimeline(plan: AssemblyPlan, sources: Map<string, InputInfo>) {
  const [w, h] = sizes[plan.aspectRatio]
  const graph: string[] = []
  const inputs: string[] = []
  function add(path: string) {
    return inputs.push(path) - 1
  }
  let seconds = 0,
    frames = 0
  for (const [i, clip] of plan.clips.entries()) {
    const source = add(clip.path)
    // Quantize boundaries instead of rounding each shot and accumulating drift.
    seconds += clip.durationSeconds
    const length = Math.round(seconds * fps) - frames
    frames += length
    const duration = length / fps
    const start = clip.trimStart ?? 0
    const vf = [
      `[${source}:v:0]trim=start=${start},setpts=PTS-STARTPTS,fps=${fps}`,
      `scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
      `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`,
      `tpad=stop_mode=clone:stop_duration=0.1,trim=end_frame=${length}`,
    ].join(',')
    if (clip.overlay) {
      const overlay = add(clip.overlay.path)
      const { startSeconds: from, endSeconds: to } = clip.overlay
      graph.push(vf + `[base${i}]`)
      graph.push(`[${overlay}:v:0]scale=${w}:-2,format=rgba[over${i}]`)
      graph.push(`[base${i}][over${i}]overlay=y=H-h:enable='between(t,${from},${to})'[v${i}]`)
    } else graph.push(vf + `[v${i}]`)
    const sound =
      sources.get(clip.path)!.audio && clip.originalVolume !== 0
        ? `[${source}:a:0]atrim=start=${start},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=${clip.originalVolume ?? 1},apad`
        : 'anullsrc=r=48000:cl=stereo'
    const samples = length * (48000 / fps)
    graph.push(
      `${sound},atrim=end_sample=${samples},afade=in:d=0.02,afade=out:st=${duration - 0.02}:d=0.02[a${i}]`
    )
  }
  const clips = plan.clips
  graph.push(clips.map((_, i) => `[v${i}]`).join('') + `concat=n=${clips.length}:v=1:a=0[film]`)
  graph.push(clips.map((_, i) => `[a${i}]`).join('') + `concat=n=${clips.length}:v=0:a=1[room]`)
  const tracks = plan.audio ?? []
  for (const [i, track] of tracks.entries()) {
    const n = add(track.path)
    const delay = Math.round(track.startSeconds * 1000)
    graph.push(
      `[${n}:a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=${track.volume ?? 1},adelay=${delay}:all=1[track${i}]`
    )
  }
  const mix = '[room]' + tracks.map((_, i) => `[track${i}]`).join('')
  graph.push(
    `${mix}amix=inputs=${tracks.length + 1}:duration=first:normalize=0,alimiter=limit=0.88:level=false:latency=1[mix]`
  )
  return { inputs, filter: graph.join(';'), frames, durationSeconds: frames / fps, width: w, height: h }
}
