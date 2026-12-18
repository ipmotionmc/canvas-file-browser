import type { TimeSegment } from '@core/operations'

// Reuse the verified build's stills. A recording never supplies a fetch URL.
// Keep the first cut of a version stable across seeks and timing edits.
export function videoPosterLoader(segments: TimeSegment[], images?: Record<string, string>) {
  if (!images) return
  const byVersion = new Map<string, string>()
  for (const shot of segments) {
    const version = shot.previewVersionId
    if (version && !byVersion.has(version) && Object.hasOwn(images, shot.id)) {
      byVersion.set(version, images[shot.id])
    }
  }
  return async (version: string) => {
    const path = byVersion.get(version)
    if (!path) return null
    try {
      const prefix = 'data:image/jpeg;base64,'
      if (path.startsWith(prefix)) {
        const bytes = Uint8Array.from(atob(path.slice(prefix.length)), (c) => c.charCodeAt(0))
        return new Blob([bytes], { type: 'image/jpeg' })
      }
      if (!/^covers\/shot-[a-f0-9]{24}\.jpg$/.test(path)) return null
      const response = await fetch(path)
      return response.ok ? await response.blob() : null
    } catch {
      // Let the standard canvas thumbnail queue extract a frame from the video.
      return null
    }
  }
}
