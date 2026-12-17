import { MAX_MEDIA_FILE_BYTES, MAX_MEDIA_TAKE_BYTES, canDetach, MAX_REPLAY_RESOURCE_BYTES, MAX_REPLAY_TOTAL_BYTES } from './limits'
import type { ReplayResource, ReplayBundle, ReplayState } from './types'
import { parseDirectoryLayout } from '../directoryLayout'
import { clone, fail, object, id, finite, string, name, validContent, validRect, validCamera } from './validation'
import { directory, nodePath } from './state'
import { reduceOperation } from './reducer'
import { validateSegments } from './timing'
export function canPreview(mime: string, document = false) {
  return document ? mime.startsWith('text/') || mime === 'application/json' : /^(image|video)\//.test(mime)
}
export function resourceBytes(resource: ReplayResource): Uint8Array {
  if (resource.encoding === 'external') fail('请从回放素材库读取媒体')
  if (resource.encoding === 'utf8') return new TextEncoder().encode(resource.data)
  // Avoid allocating a JS number for each byte of a video during checksum verification.
  const bytes = Uint8Array as typeof Uint8Array & { fromBase64?: (data: string) => Uint8Array }
  if (bytes.fromBase64) return bytes.fromBase64(resource.data)
  const binary = atob(resource.data)
  const result = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i)
  return result
}
export async function verifyResources(resources: ReplayBundle['resources'], external?: (resource: ReplayResource) => Promise<void>) {
  for (const resource of Object.values(resources)) {
    if (resource.encoding === 'external' && external) {
      await external(resource)
      continue
    }
    const bytes = resourceBytes(resource)
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)), b => b.toString(16).padStart(2, '0')).join('')
    if (bytes.byteLength !== resource.size || digest !== resource.sha256) fail('资源校验失败：' + resource.id)
  }
}
/** Parse before playback; unknown semantics fail visibly rather than producing a false history. */
export function parseReplay(value: unknown, options: { allowExternal?: boolean } = {}): ReplayBundle {
  if (!object(value) || value.format !== 'canvas-replay' || value.version !== 1 || !id(value.id) || !string(value.title, 300) || !string(value.description, 2000) || !finite(value.sourceDuration) || value.sourceDuration < 0 || value.sourceDuration > 86400000 || !object(value.initial) || !object(value.resources) || !Array.isArray(value.operations) || value.operations.length > 50000 || !object(value.presentation)) fail('回放包格式无效或版本不支持')
  const bundle = value as ReplayBundle
  let size = 0, mediaSize = 0
  if (Object.keys(bundle.resources).length > 500) fail('资源数量超过限制')
  for (const [key, r] of Object.entries(bundle.resources)) {
    if (!object(r) || !/^sha256:[a-f0-9]{64}$/.test(key) || r.id !== key || r.sha256 !== key.slice(7) || !string(r.mime, 100) || !/^(text\/[\w.+-]+|application\/(json|octet-stream)|image\/(png|jpeg|webp|gif|avif)|video\/(mp4|webm)|audio\/(mpeg|wav|ogg|mp4))$/.test(r.mime) || typeof r.data !== 'string' || r.data.length > 16 * 1024 * 1024 || !Number.isInteger(r.size) || r.size < 0) fail('资源描述无效')
    if (r.encoding === 'external') {
      if (!options.allowExternal) fail('此回放包含独立素材，请导入整个回放文件夹')
      if (!canDetach(r.mime) || r.data !== '' || !r.size || r.size > MAX_MEDIA_FILE_BYTES) fail('独立素材描述无效')
      mediaSize += r.size
      if (mediaSize > MAX_MEDIA_TAKE_BYTES) fail('单段回放素材超过 4 GiB')
      continue
    }
    if (!['utf8', 'base64'].includes(r.encoding) || r.size > MAX_REPLAY_RESOURCE_BYTES) fail('资源描述无效')
    size += r.size
  }
  if (size > MAX_REPLAY_TOTAL_BYTES) fail('回放清单内嵌资源超过 64 MiB')
  validateInitial(bundle.initial, bundle.resources)
  validateSegments(bundle.presentation.segments, bundle.sourceDuration)
  let state = bundle.initial; const ids = new Set<string>(), transactions = new Set<string>()
  for (const op of bundle.operations) {
    if (ids.has(op.id)) fail('OP 身份重复')
    if (op.context?.causedBy && !ids.has(op.context.causedBy)) fail('OP 因果引用必须指向之前的 OP')
    if (op.type === 'fs.committed') { if (transactions.has(op.data.transactionId)) fail('文件事务身份不可重复'); transactions.add(op.data.transactionId) }
    ids.add(op.id)
    state = reduceOperation(state, op, bundle.resources)
  }
  if (state.at > bundle.sourceDuration) fail('录制时长小于最后一个 OP')
  for (const segment of bundle.presentation.segments) {
    if (!segment.previewVersionId) continue
    const version = state.versions[segment.previewVersionId]
    if (!version || version.at > segment.from || version.unavailable ||
        !canPreview(bundle.resources[version.resourceId]?.mime ?? '', segment.previewDocument))
      fail('作品特写须使用该时刻已收录且类型相符的文件')
    if (segment.previewOffset !== undefined && !bundle.resources[version.resourceId].mime.startsWith('video/'))
      fail('只有视频特写支持指定起点')
  }
  const featured = bundle.presentation.featuredNodeIds
  if (featured !== undefined && (!Array.isArray(featured) || featured.length > 12 || new Set(featured).size !== featured.length || featured.some(nodeId => !id(nodeId) || !state.nodes[nodeId] || state.nodes[nodeId].deleted || state.nodes[nodeId].kind !== 'file'))) fail('推荐交付文件无效')
  return clone(bundle)
}
function validateInitial(s: ReplayState, resources: ReplayBundle['resources']) {
  if (s.sequence !== 0 || s.at !== 0 || !id(s.rootId) || !object(s.nodes) || !object(s.versions) || !object(s.sessions) || !Array.isArray(s.messages) || !Array.isArray(s.tools) || !validCamera(s.camera) || s.selectedId !== null || s.viewer !== null || Object.keys(s.nodes).length > 10000) fail('起始快照无效')
  if (s.generations !== undefined) fail('生成记录应通过 OP 重建')
  // v1 starts before the first recorded turn; historical chat belongs in OPs.
  if (Object.keys(s.sessions).length || s.messages.length || s.tools.length) fail('起始会话应通过 OP 重建')
  const root = s.nodes[s.rootId]
  if (s.canvasLayouts !== undefined) {
    if (!object(s.canvasLayouts) || Object.keys(s.canvasLayouts).length > 10000) fail('起始画布布局无效')
    for (const [nodeId, layout] of Object.entries(s.canvasLayouts)) { directory(s, nodeId); parseDirectoryLayout(layout) }
  }
  if (!root || root.parentId !== null || root.kind !== 'directory' || root.deleted || root.rect?.x !== 0 || root.rect?.y !== 0) fail('项目根目录无效')
  const names = new Set<string>()
  for (const [key, n] of Object.entries(s.nodes)) {
    if (!object(n) || !id(key) || n.id !== key || !name(n.name) || !validRect(n.rect) || !['directory', 'file'].includes(n.kind) || !Array.isArray(n.versionIds) || n.deleted) fail('起始节点无效')
    if (n.id !== s.rootId) { if (!id(n.parentId)) fail('节点父目录无效'); directory(s, n.parentId); nodePath(s, n.id) }
    if (n.kind === 'directory' && n.versionIds.length) fail('目录不能有文件版本')
    if (n.kind === 'file' && !n.versionIds.length) fail('起始文件缺少版本')
    const sibling = n.parentId + '\0' + n.name
    if (names.has(sibling)) fail('目录中存在同名节点')
    names.add(sibling)
    for (const versionId of n.versionIds) { const v = s.versions[versionId]; if (!id(versionId) || !v || v.nodeId !== n.id) fail('起始版本绑定无效') }
  }
  for (const [key, v] of Object.entries(s.versions)) if (!object(v) || !id(key) || key !== v.id || !id(v.nodeId) || !s.nodes[v.nodeId]?.versionIds.includes(v.id) || !validContent(v, resources) || v.sequence !== 0 || v.at !== 0 || !string(v.path, 2000) || v.path !== nodePath(s, v.nodeId)) fail('起始文件版本无效')
}
