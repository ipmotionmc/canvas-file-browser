import type { Operation } from '../../../src/core/operations'
import type { IconName } from '../icons'
export function opIcon(op: Operation): IconName { return op.type.startsWith('message') ? 'spark' : op.type.startsWith('fs.') ? 'folder' : op.type.startsWith('viewer') ? 'file' : op.type.startsWith('canvas') ? 'map' : op.type.startsWith('tool') ? 'code' : 'clock' }
export function opLabel(op: Operation) {
  switch (op.type) {
    case 'generation.updated': return op.data.phase + ' · ' + op.data.outputPath
    case 'chapter.marked': return op.data.title
    case 'message.created': return op.data.role === 'user' ? '提出创作需求' : 'Agent 回复'
    case 'tool.updated': return op.data.tool.title + ' · ' + ({ running: '进行中', completed: '完成', failed: '未完成' })[op.data.tool.status]
    case 'fs.committed': return op.data.changes.map(c => c.type === 'file.written' ? (c.expectedVersionId ? '更新 ' : '生成 ') + c.name : c.type === 'directory.created' ? '新建 ' + c.name : c.type === 'node.moved' ? '移动 ' + c.name : '删除文件').join('、')
    case 'viewer.opened': return '打开文件预览'
    case 'viewer.closed': return '返回画布'
    case 'canvas.camera.changed': return '调整画布镜头'
    case 'layout.changed': return '整理空间布局'
    case 'canvas.layouts.changed': return '记录真实画布布局'
    case 'session.started': return '开始创作会话'
    case 'session.status.changed': return op.data.activity
    default: return op.type
  }
}
