export const embedded = new URLSearchParams(location.search).get('embed') === '1'

// Only the curated share build can select a CDN. Never read a host from a
// replay or query string. Downloads keep the original bytes on the site.
declare const __SHOWCASE_MEDIA_BASE__: string | undefined
export const playbackBase =
  (typeof __SHOWCASE_MEDIA_BASE__ !== 'undefined' && __SHOWCASE_MEDIA_BASE__) || import.meta.env.BASE_URL

// The published site also hosts the original sidecars. A recording can
// never supply another host or turn a blob/local file into a network request.
export function originalMediaUrl(url: string) {
  if (playbackBase === import.meta.env.BASE_URL || !url.startsWith(playbackBase)) return
  const path = url.slice(playbackBase.length)
  if (/^replay-media\/[a-f0-9]{64}\.[a-z0-9]+$/.test(path)) return import.meta.env.BASE_URL + path
}
