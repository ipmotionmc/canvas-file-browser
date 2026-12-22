// timeline.json: { version, width, height, fps, clips: [{ id, src, type, in, out }] }. Times are seconds.
const blankProject = () => ({ version: 1, width: 1920, height: 1080, fps: 30, clips: [] })
function readProject(text) {
  if (!text.trim()) return blankProject()
  const data = JSON.parse(text)
  if (data.version !== 1 || !Array.isArray(data.clips)) throw Error('timeline.json 的格式不受支持')
  return { ...blankProject(), ...data, clips: data.clips.filter((c) => typeof c.src === 'string' && c.out > c.in).map((c) => ({ ...c, id: c.id || crypto.randomUUID() })) }
}
const lengthOf = (clips) => clips.reduce((n, c) => n + c.out - c.in, 0)
const clock = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0') + '.' + Math.floor(t % 1 * 10)
const nameOf = (src) => src.split('/').at(-1).replace('project:', '')
/** One frame of a clip, for thumbnails and strips. */
function frameOf(clip, at = clip.in) {
  return new Promise((resolve) => {
    const image = clip.type === 'image', node = document.createElement(image ? 'img' : 'video')
    const done = (value) => { clearTimeout(timer); resolve(value) }, timer = setTimeout(() => done(null), 5000)
    node.crossOrigin = 'anonymous'
    node.onerror = () => done(null)
    if (image) node.onload = () => done({ node, width: node.naturalWidth, height: node.naturalHeight })
    else { node.muted = true; node.preload = 'auto'; node.onloadeddata = () => { node.onseeked = () => done({ node, width: node.videoWidth, height: node.videoHeight }); node.currentTime = Math.max(0.001, at) } }
    node.src = bohu.url(clip.src)
  })
}
function cover(ctx, { node, width, height }, x, y, w, h) {
  const k = Math.max(w / width, h / height)
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
  ctx.drawImage(node, x + (w - width * k) / 2, y + (h - height * k) / 2, width * k, height * k)
  ctx.restore()
}
async function picture(path) {
  const response = await fetch(bohu.url(path)).catch(() => null)
  if (!response?.ok) return null
  const node = await createImageBitmap(await response.blob()).catch(() => null)
  return node && { node, width: node.width, height: node.height }
}
/** How long the film is, from the editor's own file. */
async function filmLength() {
  try {
    const { metadata, timeline } = JSON.parse((await bohu.files.read('project.json')).text), items = timeline?.items ?? []
    return items.filter((i) => i.type === 'video' || i.type === 'image').length + ' 段 · ' + clock(Math.max(0, ...items.map((i) => i.from + i.durationInFrames)) / metadata.fps)
  } catch { return undefined }
}
