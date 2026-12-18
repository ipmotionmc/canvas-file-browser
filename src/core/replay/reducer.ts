import { generationSchema } from './generation'
import type { ReplayState, ReplayNode, Operation, FileChange, ReplayBundle } from './types'
import { parseDirectoryLayout } from '../directoryLayout'
import { clone, fail, object, string, id, name, finite, validContent, validRect, validCamera } from './validation'
import { node, directory, uniqueName, references, referenceVersions, nodePath } from './state'
function applyFileChanges(s: ReplayState, changes: FileChange[], op: Operation, resources: ReplayBundle['resources']) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 1000) fail('文件事务无效')
  // Both native recorders use scan-order coordinates for newly observed files.
  // These can repeat across scans. Hand-authored replay rects remain authoritative.
  const scanned = op.actor.kind === 'external' && (op.actor.id === 'filesystem' || op.actor.id === 'project-changes')
  for (const c of changes) {
    if (!object(c) || !id(c.id)) fail('文件变化无效')
    if (c.type === 'directory.created' || c.type === 'file.written') {
      directory(s, c.parentId)
      if (!name(c.name)) fail('文件名称无效')
      uniqueName(s, c.parentId, c.name, c.id)
      if (c.type === 'directory.created') {
        if (!validRect(c.rect)) fail('目录初始布局无效')
        if (s.nodes[c.id]) fail('节点身份不可复用')
        s.nodes[c.id] = { id: c.id, parentId: c.parentId, name: c.name, rect: clone(c.rect), kind: 'directory', versionIds: [] }
        if (scanned) s.nodes[c.id].autoLayout = true
      } else {
        if (!id(c.versionId) || s.versions[c.versionId] || !validContent(c, resources)) fail('文件版本或资源无效')
        let n = s.nodes[c.id]
        if (n) {
          if (n.deleted || n.kind !== 'file' || n.versionIds.at(-1) !== c.expectedVersionId || n.parentId !== c.parentId || n.name !== c.name) fail('文件前置版本或路径不匹配')
          if (c.initialRect !== undefined) fail('已有文件写入不接受布局，请使用 layout.changed')
        } else {
          if (c.expectedVersionId !== null) fail('新文件的前置版本必须为空')
          if (!validRect(c.initialRect)) fail('新文件初始布局无效')
          n = { id: c.id, parentId: c.parentId, name: c.name, rect: clone(c.initialRect), kind: 'file', versionIds: [] }; s.nodes[c.id] = n
          if (scanned) n.autoLayout = true
        }
        n.versionIds.push(c.versionId)
        s.versions[c.versionId] = { id: c.versionId, nodeId: c.id, resourceId: c.resourceId, ...(c.unavailable && { unavailable: clone(c.unavailable) }), sequence: op.sequence, at: op.at, path: nodePath(s, c.id) }
      }
    } else if (c.type === 'node.moved') {
      const n = node(s, c.id); directory(s, c.parentId)
      if (n.id === s.rootId || n.parentId !== c.expectedParentId || n.name !== c.expectedName || !name(c.name)) fail('移动前置路径不匹配')
      let ancestor: ReplayNode | undefined = s.nodes[c.parentId]
      while (ancestor) { if (ancestor.id === n.id) fail('目录不可移入自身'); ancestor = ancestor.parentId ? s.nodes[ancestor.parentId] : undefined }
      uniqueName(s, c.parentId, c.name, c.id); n.parentId = c.parentId; n.name = c.name
    } else if (c.type === 'node.removed') {
      const n = node(s, c.id); if (n.id === s.rootId) fail('不可移除项目根目录')
      const remove = (n: ReplayNode) => { n.deleted = true; for (const child of Object.values(s.nodes)) if (!child.deleted && child.parentId === n.id) remove(child) }
      remove(n)
      if (s.selectedId && s.nodes[s.selectedId]?.deleted) s.selectedId = null
      if (s.viewer && s.nodes[s.viewer.nodeId]?.deleted) s.viewer = null
    } else fail('未知文件变化类型')
  }
}
/** An atomic pure reducer: a rejected OP leaves the input state untouched. */
export function reduceOperation(previous: ReplayState, op: Operation, resources: ReplayBundle['resources']): ReplayState {
  if (!object(op) || typeof op.type !== 'string' || !id(op.id) || op.sequence !== previous.sequence + 1 || !finite(op.at) || op.at < previous.at || !object(op.actor) || !['user', 'agent', 'system', 'external'].includes(op.actor.kind) || !id(op.actor.id) || !object(op.data)) fail('OP 的身份、顺序或时间无效')
  if (op.context && (!object(op.context) || Object.values(op.context).some(v => !id(v)))) fail('OP 因果上下文无效')
  // A token or camera update must not copy every starting file and every
  // layout. Only detach the branches that the transaction can mutate.
  const s = { ...previous }
  if (op.type === 'fs.committed' || op.type === 'layout.changed') s.nodes = clone(previous.nodes)
  if (op.type === 'fs.committed') s.versions = { ...previous.versions }
  if (op.type.startsWith('session.')) s.sessions = clone(previous.sessions)
  if (op.type.startsWith('message.')) s.messages = clone(previous.messages)
  if (op.type === 'tool.updated') s.tools = clone(previous.tools)
  if (op.type === 'generation.updated') s.generations = { ...previous.generations }
  switch (op.type) {
    case 'session.started': {
      const v = op.data.session
      if (!object(v) || !id(v.id) || s.sessions[v.id] || !string(v.title, 300) || !string(v.provider, 80) || v.status !== 'idle' || !string(v.activity, 1000)) fail('会话起始状态无效')
      s.sessions[v.id] = clone(v); break
    }
    case 'session.status.changed': {
      const v = op.data, session = id(v.sessionId) && Object.hasOwn(s.sessions, v.sessionId) ? s.sessions[v.sessionId] : null
      if (!session || !['idle', 'running', 'completed', 'failed'].includes(v.status) || !string(v.activity, 1000)) fail('会话状态无效')
      session.status = v.status; session.activity = v.activity; break
    }
    case 'message.created': {
      const v = op.data
      if (!id(v.id) || s.messages.some(m => m.id === v.id) || !id(v.sessionId) || !Object.hasOwn(s.sessions, v.sessionId) || !['user', 'assistant'].includes(v.role) || !string(v.text)) fail('消息创建无效')
      const refs = references(s, v.references)
      s.messages.push({ ...clone(v), references: refs, referenceVersions: referenceVersions(s, refs, v.referenceVersions), revision: 0, complete: false, createdSequence: op.sequence }); break
    }
    case 'message.text.replaced':
    case 'message.text.appended': {
      const v = op.data, message = s.messages.find(m => m.id === v.id)
      if (!message || message.complete || message.revision !== v.expectedRevision || !string(v.text) || (op.type === 'message.text.replaced' ? 0 : message.text.length) + v.text.length > 200000) fail('消息增量的前置版本无效')
      message.text = op.type === 'message.text.replaced' ? v.text : message.text + v.text; message.revision++; break
    }
    case 'message.completed': {
      const v = op.data, message = s.messages.find(m => m.id === v.id)
      if (!message || message.complete || message.revision !== v.expectedRevision) fail('消息完成状态无效')
      message.complete = true; message.revision++; break
    }
    case 'tool.updated': {
      const v = op.data.tool, old = object(v) && s.tools.find(t => t.id === v.id)
      if (!object(v) || !id(v.id) || !id(v.sessionId) || !Object.hasOwn(s.sessions, v.sessionId) || !string(v.title, 300) || !string(v.detail, 10000) || !['running', 'completed', 'failed'].includes(v.status) || old && (old.sessionId !== v.sessionId || old.status !== 'running' && old.status !== v.status)) fail('工具展示状态无效')
      const refs = references(s, v.references)
      const next = { ...clone(v), references: refs, referenceVersions: referenceVersions(s, refs, v.referenceVersions) }
      if (old) Object.assign(old, next, { createdSequence: old.createdSequence }); else s.tools.push({ ...next, createdSequence: op.sequence })
      break
    }
    case 'generation.updated': {
      const fact = generationSchema.parse(op.data)
      const jobs = s.generations ??= {}
      const prior = jobs[fact.jobId]
      if (prior && (prior.kind !== fact.kind || prior.state === 'succeeded' && fact.state !== 'succeeded'))
        fail('生成记录状态冲突')
      if (prior?.recipe && fact.recipe && JSON.stringify(prior.recipe) !== JSON.stringify(fact.recipe))
        fail('生成配方不能改变')
      jobs[fact.jobId] = { ...prior, ...fact, recipe: prior?.recipe ?? fact.recipe }
      break
    }
    case 'fs.committed': if (!id(op.data.transactionId)) fail('事务身份无效'); applyFileChanges(s, op.data.changes, op, resources); break
    case 'layout.changed':
      if (!Array.isArray(op.data.changes) || op.data.changes.length > 1000 || new Set(op.data.changes.map(c => c.nodeId)).size !== op.data.changes.length) fail('布局更新无效')
      for (const c of op.data.changes) {
        if (!validRect(c.rect)) fail('布局尺寸无效')
        if (c.nodeId === s.rootId && (c.rect.x !== 0 || c.rect.y !== 0)) fail('逻辑根保持原点，请使用相机定位')
        const target = node(s, c.nodeId)
        target.rect = clone(c.rect)
        delete target.autoLayout
      }
      break
    case 'canvas.layouts.changed':
      if (!object(op.data.layouts) || Object.keys(op.data.layouts).length > 10000) fail('画布布局快照无效')
      s.canvasLayouts = { ...previous.canvasLayouts }
      for (const [nodeId, layout] of Object.entries(op.data.layouts)) {
        directory(s, nodeId)
        s.canvasLayouts[nodeId] = clone(parseDirectoryLayout(layout))
      }
      break
    case 'canvas.camera.changed': if (!validCamera(op.data)) fail('镜头参数无效'); s.camera = clone(op.data); break
    case 'canvas.selection.changed': if (op.data.nodeId !== null) node(s, op.data.nodeId); s.selectedId = op.data.nodeId; break
    case 'viewer.opened': {
      const n = node(s, op.data.nodeId), version = s.versions[op.data.versionId]
      if (n.kind !== 'file' || !version || version.nodeId !== n.id) fail('预览文件版本无效')
      s.viewer = clone(op.data); break
    }
    case 'viewer.closed': s.viewer = null; break
    case 'chapter.marked': if (!string(op.data.title, 200)) fail('章节名称无效'); break
    default: fail('不支持的 OP 类型：' + (op as Operation).type)
  }
  s.sequence = op.sequence; s.at = op.at
  return s
}
