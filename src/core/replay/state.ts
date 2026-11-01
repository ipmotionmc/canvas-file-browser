import type { ReplayNode, ReplayState } from './types'
import { id, fail, string, name, object } from './validation'
export const node = (s: ReplayState, nodeId: string, live = true) => { const n = id(nodeId) && s.nodes[nodeId]; return n && (!live || !n.deleted) ? n : fail('节点不存在：' + nodeId) }
export const directory = (s: ReplayState, nodeId: string) => { const n = node(s, nodeId); return n.kind === 'directory' ? n : fail('父节点不是目录') }
export const uniqueName = (s: ReplayState, parentId: string, childName: string, except?: string) => {
  if (Object.values(s.nodes).some(n => !n.deleted && n.parentId === parentId && n.name === childName && n.id !== except)) fail('目录中存在同名节点：' + childName)
}
export const references = (s: ReplayState, ids: unknown): string[] => {
  if (!Array.isArray(ids) || ids.length > 100 || ids.some(i => !id(i) || !s.nodes[i])) fail('文件引用无效')
  return ids
}
/** A delivery link remains attached to the version observed by that message/tool. */
export function referenceVersions(s: ReplayState, refs: string[], explicit?: Record<string, string>): Record<string, string> {
  if (explicit !== undefined && (!object(explicit) || Object.keys(explicit).some(key => !refs.includes(key)))) fail('引用版本不属于当前引用')
  const result: Record<string, string> = {}
  for (const nodeId of refs) {
    const versionId = explicit && Object.hasOwn(explicit, nodeId) ? explicit[nodeId] : s.nodes[nodeId].versionIds.at(-1)
    if (versionId !== undefined) {
      if (!id(versionId) || !s.versions[versionId] || s.versions[versionId].nodeId !== nodeId) fail('文件引用版本无效')
      result[nodeId] = versionId
    }
  }
  return result
}
export function nodePath(s: ReplayState, nodeId: string): string {
  const parts: string[] = [], visited = new Set<string>()
  let n: ReplayNode | undefined = node(s, nodeId, false)
  while (n) { if (visited.has(n.id)) fail('目录存在循环'); visited.add(n.id); if (n.id !== s.rootId) parts.unshift(n.name); n = n.parentId ? s.nodes[n.parentId] : undefined }
  return parts.join('/')
}
export function createReplayState(projectName = '创作项目'): ReplayState {
  if (!name(projectName)) fail('项目名称无效')
  return { sequence: 0, at: 0, rootId: 'root', nodes: { root: { id: 'root', parentId: null, name: projectName, kind: 'directory', rect: { x: 0, y: 0, width: 1200, height: 760 }, versionIds: [] } }, versions: {}, sessions: {}, messages: [], tools: [], camera: { x: 600, y: 380, zoom: 1 }, selectedId: null, viewer: null }
}
