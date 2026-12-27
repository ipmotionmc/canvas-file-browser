import type { ReviewNote, Stroke } from './review'

export const INK = '#ff3b30'
/** Pen width as a share of the picture's width, the same on screen and in the saved frame. */
export const INK_WIDTH = 0.006
const MAX_WIDTH = 1920

export function drawStrokes(context: CanvasRenderingContext2D, strokes: Stroke[], width: number, height: number) {
  context.save()
  context.strokeStyle = INK
  context.lineWidth = Math.max(2, width * INK_WIDTH)
  context.lineCap = context.lineJoin = 'round'
  for (const line of strokes) {
    context.beginPath()
    context.moveTo(line[0] * width, line[1] * height)
    for (let i = 2; i < line.length; i += 2) context.lineTo(line[i] * width, line[i + 1] * height)
    context.stroke()
  }
  context.restore()
}

function event(target: HTMLMediaElement, name: string, ms = 8000) {
  return new Promise<void>((resolve, reject) => {
    const done = () => { clear(); resolve() }
    const fail = () => { clear(); reject(new Error('视频无法读取')) }
    const timer = setTimeout(() => { clear(); reject(new Error('截图超时')) }, ms)
    const clear = () => { clearTimeout(timer); target.removeEventListener(name, done); target.removeEventListener('error', fail) }
    target.addEventListener(name, done, { once: true })
    target.addEventListener('error', fail, { once: true })
  })
}

/** The frame at each note, with what was drawn on it, as base64 PNG. A video of its own is used, so the player on screen
 * stays where the viewer left it. The file is served with CORS headers, so reading the pixels back is allowed. */
export async function captureFrames(url: string, notes: ReviewNote[]): Promise<string[]> {
  const video = document.createElement('video')
  video.crossOrigin = 'anonymous'
  video.muted = true
  video.preload = 'auto'
  video.src = url
  try {
    await event(video, 'loadeddata', 15000)
    const scale = Math.min(1, MAX_WIDTH / video.videoWidth)
    const width = Math.round(video.videoWidth * scale), height = Math.round(video.videoHeight * scale)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')!
    const shots: string[] = []
    for (const note of notes) {
      const seeked = event(video, 'seeked')
      video.currentTime = Math.min(Math.max(0, note.t), Math.max(0, video.duration - 0.001))
      await seeked
      context.drawImage(video, 0, 0, width, height)
      if (note.strokes?.length) drawStrokes(context, note.strokes, width, height)
      shots.push(canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, ''))
    }
    return shots
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}
