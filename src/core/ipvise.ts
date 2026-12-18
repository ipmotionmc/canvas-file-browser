import { z } from 'zod'
import type { IpScope } from './ipviseRoute'
import { emptyLayout, parseDirectoryLayout } from './directoryLayout'

const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const coord = z.number().min(-1e7).max(1e7)
const size = z.number().positive().max(1e6).optional()
const input = z.object({
  prompt: z.string().max(65536).optional(),
  model: z.string().max(256).optional(),
  connectedRefOrder: z.array(identifier).max(256).optional(),
})
const draft = z.object({
  surface: z.enum(['node', 'modal']),
  draft: z.object({
    modeState: input.optional(),
    currentMode: z.enum(['generate_video', 'generate_video_first_last_frame']).optional(),
    modeStates: z.object({
      generate_video: input.optional(),
      generate_video_first_last_frame: input.optional(),
    }).optional(),
  }),
})
// The transfer contract contains only copied project content, never the full
// page state, session identifiers or resolved download addresses.
const snapshot = z.object({
  nodes: z.array(z.object({
    clientId: identifier, type: identifier, label: z.string().max(1024).optional(),
    position: z.object({ x: coord, y: coord }),
    dimensions: z.object({ width: size, height: size }),
    itemId: identifier.nullish(), parentId: identifier.nullish(),
    data: z.object({
      text: z.string().max(1000000).optional().catch(undefined),
      initialInputDrafts: z.array(draft).max(4).optional().catch(undefined),
    }),
  })).min(1).max(5000),
  edges: z.array(z.object({ clientId: identifier, source: identifier, target: identifier, type: identifier })).max(20000),
})

export function readIpviseSelection(raw: string) {
  if (!raw || raw.length > 8 * 1024 * 1024) throw Error('画布快照为空或过大，请分批复制')
  let payload: unknown
  try { payload = JSON.parse(raw) } catch { throw Error('无法识别画布快照') }
  const parsed = snapshot.safeParse(payload)
  if (!parsed.success) throw Error('无法识别画布快照')
  const { nodes, edges } = parsed.data
  const byId = new Map(nodes.map(node => [node.clientId, node]))
  if (nodes.length !== byId.size) throw Error('节点标识重复')
  for (const node of nodes) {
    let parent = node.parentId, depth = 0
    while (parent) {
      const group = byId.get(parent)
      if (group?.type !== 'group' || ++depth > 32) throw Error('分组关系缺失、循环或层级过深')
      parent = group.parentId
    }
  }
  for (const edge of edges) if (!byId.has(edge.target)) throw Error('连线缺少目标节点')
  return parsed.data
}

export type IpSelection = ReturnType<typeof readIpviseSelection>
type Node = IpSelection['nodes'][number]
export type IpExtension = 'jpg' | 'png' | 'webp' | 'avif' | 'gif' | 'mp4' | 'webm' | 'mp3' | 'wav' | 'm4a' | 'ogg' | 'mov'
export type IpAsset = { extension: IpExtension } & ({ bytes: Uint8Array } | { staged: string })

function nameOf(node: Node, index: number) {
  const name = (node.label || node.type).normalize('NFC').replace(/[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, ' ').trim().replace(/[. ]+$/, '')
  return String(index + 1).padStart(2, '0') + ' ' + Array.from(name || '节点').slice(0, 42).join('')
}

export function ipviseFiles(project: string, scope: IpScope, graph: IpSelection, assets: Map<string, IpAsset>) {
  const files = new Map<string, string | Uint8Array | {staged: string}>()
  const layouts = new Map([['', emptyLayout()]])
  const nodes = new Map(graph.nodes.map((node, i) => [node.clientId, { node, name: nameOf(node, i) }]))
  function folder(id?: string | null): string {
    if (!id) return ''
    const parent = nodes.get(id)!
    return folder(parent.node.parentId) + parent.name + '/'
  }
  const index = graph.nodes.map((node, i) => {
    const dir = folder(node.parentId)
    const base = nodes.get(node.clientId)!.name
    const group = node.type === 'group'
    const asset = !group && assets.get(node.clientId)
    const title = asset ? base + ('staged' in asset ? '.' : ' · 预览.') + asset.extension
      : base + (group ? '' : node.type === 'text' ? '.md' : ' · 节点.md')
    const path = dir + title
    if (!layouts.has(dir)) layouts.set(dir, emptyLayout())
    const parent = node.parentId ? nodes.get(node.parentId)!.node.position : { x: 0, y: 0 }
    const { width = 360, height = 204 } = node.dimensions
    layouts.get(dir)!.items[title] = {
      x: node.position.x - parent.x, y: node.position.y - parent.y,
      width: Math.max(1, width), height: Math.max(1, height), z: i,
      ...(group ? { scale: 1, originX: 0, originY: 0 } : {}),
    }
    const drafts = (node.data.initialInputDrafts ?? []).map(({surface, draft}) => {
      const state = draft.currentMode ? draft.modeStates?.[draft.currentMode] : draft.modeState
      return { surface, ...state }
    }).filter(d => d.model || d.prompt || d.connectedRefOrder?.length)
    const notes = drafts.map(d => [d.model, d.prompt].filter(Boolean).join('\n\n')).filter(Boolean)
    if (group && !layouts.has(path + '/')) layouts.set(path + '/', emptyLayout())
    if (asset) files.set(path, 'staged' in asset ? asset : asset.bytes)
    else if (!group) files.set(path, node.type === 'text' && node.data.text ? node.data.text :
      ['# ' + base, 'IPvise · ' + node.type, '未取得可用预览',
        ...notes.map(text => '## 输入草稿\n\n' + text)].join('\n\n'))
    return { clientId: node.clientId, type: node.type, itemId: node.itemId, parentId: node.parentId, label: node.label,
      path, drafts, content: group ? 'group' : asset ? ('staged' in asset ? 'original' : 'preview') :
        node.type === 'text' && node.data.text ? 'text' : 'note' }
  })
  for (const [dir, layout] of layouts) files.set(dir + '.canvas/layout.json', JSON.stringify(parseDirectoryLayout(layout)))
  files.set('.canvas/ipvise.json', JSON.stringify({ version: 1, project, scope, nodes: index, edges: graph.edges }, null, 2))
  return { files, index }
}
