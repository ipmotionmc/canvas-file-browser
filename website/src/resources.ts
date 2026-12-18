import type { ReplayMedia } from './replayMedia'
import { resourceBytes, nodePath, type ReplayBundle, type ReplayResource, type ReplayState } from '../../src/core/operations'
export class ResourceUrls {
  private urls = new Map<string, string>()
  constructor(readonly resources: ReplayBundle['resources'],private media?:ReplayMedia) {}
  download(resourceId: string) {
    const resource = this.resources[resourceId]
    if (resource?.encoding === 'external' && this.media?.originalUrl) return this.media.originalUrl(resource)
    return this.get(resourceId)
  }
  get(resourceId: string) {
    if (this.urls.has(resourceId)) return this.urls.get(resourceId)!
    const resource = this.resources[resourceId]
    if (!resource) return ''
    const url = resource.encoding === 'external' ? this.media?.url(resource) ?? '' : URL.createObjectURL(new Blob([resourceBytes(resource) as Uint8Array<ArrayBuffer>], { type: resource.mime }))
    this.urls.set(resourceId, url); return url
  }
  dispose() { for (const url of this.urls.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url); this.urls.clear() }
}
export function textOf(resource?: ReplayResource) { return !resource || resource.encoding === 'external' ? '' : resource.encoding === 'utf8' ? resource.data : new TextDecoder().decode(resourceBytes(resource)) }
export function attachmentInSnapshot(state: ReplayState, csvPath: string, reference: string) {
  if (!reference || /^[a-z][\w+.-]*:|^[\/\\]/i.test(reference)) return null
  const parts = csvPath.split('/').slice(0, -1)
  for (const part of reference.replace(/\\/g, '/').split('/')) { if (part === '..') { if (!parts.length) return null; parts.pop() } else if (part && part !== '.') parts.push(part) }
  const path = parts.join('/')
  const file = Object.values(state.nodes).find(n => !n.deleted && n.kind === 'file' && nodePath(state, n.id) === path)
  return file ? state.versions[file.versionIds.at(-1)!] : null
}
export async function textResource(data: string, mime = 'text/plain'): Promise<ReplayResource> {
  const bytes = new TextEncoder().encode(data), sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('')
  return { id: 'sha256:' + sha256, sha256, mime, size: bytes.length, encoding: 'utf8', data }
}

export const bundleFilename = (id: string) => id.replace(/[^A-Za-z0-9._-]/g, '-') + '.canvas-replay.json'
