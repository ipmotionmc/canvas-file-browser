import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createReplayState, OperationRecorder, verifyResources, type ReplayResource, type OperationData, type OperationType, type OperationActor, type FileChange, type TimeSegment } from '../src/core/operations.ts'

const root = new URL('../', import.meta.url)
const resources: Record<string, ReplayResource> = {}
function textResource(data: string, mime = 'text/markdown') {
  const bytes = Buffer.from(data), sha256 = createHash('sha256').update(bytes).digest('hex'), id = 'sha256:' + sha256
  resources[id] = { id, sha256, mime, size: bytes.length, encoding: 'utf8', data }; return id
}
async function binaryResource(path: string, mime: string) {
  const bytes = await readFile(new URL(path, root)), sha256 = createHash('sha256').update(bytes).digest('hex'), id = 'sha256:' + sha256
  resources[id] = { id, sha256, mime, size: bytes.length, encoding: 'base64', data: bytes.toString('base64') }; return id
}
const coast = await binaryResource('website/demo-assets/coast-editorial.png', 'image/png')
const meadow = await binaryResource('website/demo-assets/meadow-editorial.png', 'image/png')
const clip = await binaryResource('website/demo-assets/color-sample.mp4', 'video/mp4')
const brief = textResource('# 创作简报\n\n为「素材画布」写一支 30 秒宣传片。\n\n- 小朋友只出镜说一句话。\n- 其余使用成人录屏和参考风景。\n- 展示像地图一样浏览文件、Agent 生成文件、打开分镜表。\n- 交付普通 Markdown 脚本与 CSV 分镜表。\n\n两张风景图仅用于气氛参考；色彩样片是已有演示素材。\n')
const script1 = textResource('# 素材画布 · 30 秒宣传脚本\n\n## 01 / 一句好奇 · 0–5 秒\n\n小朋友看向镜头：\n「电脑里的文件，能不能换一种打开方式？」\n\n## 02 / 目录变成地图 · 5–14 秒\n\n成人录屏从全局画布缓缓推进。文件夹成为群组，照片、脚本与分镜留在各自的位置。\n\n旁白：「像看地图一样，放大看内容，缩小看关系。」\n\n## 03 / 想法成为文件 · 14–24 秒\n\n在 Agent 对话里输入需求。展示真实的脚本与分镜表文件出现，打开检查内容。\n\n旁白：「把想法交给 Agent，把成果留在自己的目录。」\n\n## 04 / 留下下一步 · 24–30 秒\n\n拉远回到整个项目。片名与字幕停留两秒。\n\n字幕：素材画布，让创作看得见。\n')
const script2 = textResource('# 素材画布 · 30 秒宣传脚本\n\n## 01 / 一句好奇 · 0–5 秒\n\n小朋友看向镜头，自然地问：\n「文件夹为什么不能像地图一样，放大就能看到里面呢？」\n\n## 02 / 目录变成地图 · 5–14 秒\n\n成人录屏从全局画布缓缓推进。文件夹成为群组，照片、脚本与分镜留在各自的位置。\n\n旁白：「像看地图一样，放大看内容，缩小看关系。」\n\n## 03 / 想法成为文件 · 14–24 秒\n\n在 Agent 对话里输入需求。脚本与分镜表出现在本地目录，打开检查，再引用文件继续修改。\n\n旁白：「把想法交给 Agent，把成果留在自己的目录。」\n\n## 04 / 留下下一步 · 24–30 秒\n\n拉远回到整个项目。片名与字幕停留两秒。\n\n字幕：素材画布，让创作看得见。\n\n---\n本版修改：小朋友开场更自然；其余节奏和总时长保持 30 秒。\n')
const csv1 = textResource('镜号,时长,画面,台词,参考图\n01,5,小朋友看向镜头,电脑里的文件，能不能换一种打开方式？,../参考图/海岸日落.png\n02,9,缩放进入目录群组,像看地图一样，放大看内容，缩小看关系。,../参考图/草地花园.png\n03,10,Agent 写入脚本和分镜表,把想法交给 Agent，把成果留在自己的目录。,../参考图/海岸日落.png\n04,6,拉远回到整个项目,素材画布，让创作看得见。,../参考图/海岸日落.png|../参考图/草地花园.png\n', 'text/csv')
const csv2 = textResource(resources[csv1].data.replace('电脑里的文件，能不能换一种打开方式？', '文件夹为什么不能像地图一样，放大就能看到里面呢？'), 'text/csv')
const draft = textResource('创作草稿\n\n核心比喻：文件夹是一张可以走进去的地图。\n小朋友只提问题，成人录屏展示操作。\n', 'text/plain')
const user: OperationActor = { kind: 'user', id: 'director' }, agent: OperationActor = { kind: 'agent', id: 'agent-demo' }, system: OperationActor = { kind: 'system', id: 'workspace' }
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
const file = (id: string, parentId: string, name: string, versionId: string, resourceId: string, box: ReturnType<typeof rect>, expectedVersionId: string | null = null): FileChange => ({ type: 'file.written', id, parentId, name, versionId, resourceId, ...(expectedVersionId === null ? { initialRect: box } : {}), expectedVersionId })
const initialRecorder = new OperationRecorder(createReplayState('素材画布宣传片'), resources, () => 0)
initialRecorder.append('fs.committed', { transactionId: 'initial-files', changes: [
  { type: 'directory.created', id: 'references', parentId: 'root', name: '参考图', rect: rect(52, 122, 350, 466) },
  { type: 'directory.created', id: 'deliveries', parentId: 'root', name: '创作成果', rect: rect(432, 122, 714, 466) },
  file('brief', 'root', '创作简报.md', 'brief-v1', brief, rect(52, 24, 1094, 68)),
  file('coast', 'references', '海岸日落.png', 'coast-v1', coast, rect(20, 58, 310, 170)),
  file('meadow', 'references', '草地花园.png', 'meadow-v1', meadow, rect(20, 252, 310, 170)),
] }, system, { at: 0 })
const initial = initialRecorder.snapshot(); initial.sequence = 0
for (const version of Object.values(initial.versions)) version.sequence = 0
const recorder = new OperationRecorder(initial, resources, () => 0)
let source = 0
const emit = <K extends OperationType>(at: number, type: K, data: OperationData[K], actor = agent) => { source = at; recorder.append(type, data, actor, { at, context: { sessionId: 'session-1', turnId: at < 133000 ? 'turn-1' : 'turn-2' } }) }
const message = (at: number, id: string, role: 'user' | 'assistant', text: string, refs: string[] = []) => { emit(at, 'message.created', { id, sessionId: 'session-1', role, text, references: refs }, role === 'user' ? user : agent); emit(at + 50, 'message.completed', { id, expectedRevision: 0 }, role === 'user' ? user : agent) }
const tool = (at: number, id: string, title: string, status: 'running' | 'completed', detail: string, refs: string[] = []) => emit(at, 'tool.updated', { tool: { id, sessionId: 'session-1', title, status, detail, references: refs } })
emit(0, 'chapter.marked', { title: '从一句想法开始' }, system)
emit(100, 'session.started', { session: { id: 'session-1', provider: '示例 Agent', title: '把想法变成一支宣传片', status: 'idle', activity: '准备就绪' } }, system)
message(800, 'user-1', 'user', '参考这两张图，帮我写一支 30 秒宣传片。小朋友只说一句话，其他画面用录屏。保存脚本和 CSV 分镜表。', ['coast', 'meadow', 'brief'])
emit(1900, 'session.status.changed', { sessionId: 'session-1', status: 'running', activity: '正在整理创作思路' })
emit(2400, 'message.created', { id: 'assistant-1', sessionId: 'session-1', role: 'assistant', text: '', references: [] })
emit(2800, 'message.text.appended', { id: 'assistant-1', expectedRevision: 0, text: '我会用「像地图一样浏览文件」作为主线，' })
emit(3400, 'message.text.appended', { id: 'assistant-1', expectedRevision: 1, text: '先写脚本，再拆成四个镜头。文件会保存到「创作成果」。' })
emit(4000, 'message.completed', { id: 'assistant-1', expectedRevision: 2 })
tool(6000, 'read-materials', '阅读创作简报与参考图', 'running', '查看项目简报、海岸日落.png 和草地花园.png。', ['brief', 'coast', 'meadow'])
tool(8000, 'read-materials', '阅读创作简报与参考图', 'completed', '参考资料已整理。', ['brief', 'coast', 'meadow'])
tool(10000, 'write-files', '编写脚本与分镜', 'running', '正在构思开场、镜头节奏与旁白。')
emit(120000, 'chapter.marked', { title: '想法成为本地文件' }, system)
emit(120100, 'fs.committed', { transactionId: 'first-delivery', changes: [file('script', 'deliveries', '宣传脚本.md', 'script-v1', script1, rect(22, 60, 300, 328)), file('storyboard', 'deliveries', '分镜表.csv', 'storyboard-v1', csv1, rect(346, 60, 346, 328)), file('draft', 'deliveries', '想法草稿.txt', 'draft-v1', draft, rect(22, 406, 290, 40))] })
tool(120500, 'write-files', '编写脚本与分镜', 'completed', '已保存 Markdown 脚本和普通 CSV 分镜表。', ['script', 'storyboard'])
message(121000, 'assistant-2', 'assistant', '第一版已写好：四个镜头，共 30 秒。可以直接在画布里打开检查。', ['script', 'storyboard'])
emit(122000, 'session.status.changed', { sessionId: 'session-1', status: 'completed', activity: '第一版已交付' })
emit(123000, 'canvas.camera.changed', { x: 770, y: 354, zoom: 1.16 }, user)
emit(124000, 'canvas.selection.changed', { nodeId: 'script' }, user)
emit(125000, 'viewer.opened', { nodeId: 'script', versionId: 'script-v1' }, user)
emit(132000, 'viewer.closed', {}, user)
emit(133000, 'chapter.marked', { title: '说出想改的地方' }, system)
message(133100, 'user-2', 'user', '开场换成小朋友自然地问：“文件夹为什么不能像地图一样，放大就能看到里面呢？” 分镜同步修改，总时长保持 30 秒。', ['script', 'storyboard'])
emit(134000, 'session.status.changed', { sessionId: 'session-1', status: 'running', activity: '正在修改开场并同步分镜' })
tool(135000, 'revise-files', '修改脚本，同步分镜', 'running', '保留其余镜头和时长，只修改开场台词。', ['script', 'storyboard'])
emit(174000, 'fs.committed', { transactionId: 'revise-opening', changes: [file('script', 'deliveries', '宣传脚本.md', 'script-v2', script2, rect(22, 60, 300, 328), 'script-v1'), file('storyboard', 'deliveries', '分镜表.csv', 'storyboard-v2', csv2, rect(346, 60, 346, 328), 'storyboard-v1')] })
tool(174500, 'revise-files', '修改脚本，同步分镜', 'completed', '两份文件的开场台词已统一更新。', ['script', 'storyboard'])
message(175000, 'assistant-3', 'assistant', '开场已经更新，分镜表也同步了。原来的文件身份和位置都保留，每份成果现在都有两个可查看的版本。', ['script', 'storyboard'])
emit(176000, 'session.status.changed', { sessionId: 'session-1', status: 'completed', activity: '修改完成' })
emit(177000, 'viewer.opened', { nodeId: 'storyboard', versionId: 'storyboard-v2' }, user)
emit(181000, 'viewer.closed', {}, user)
emit(182000, 'chapter.marked', { title: '交付留在自己的目录' }, system)
emit(183000, 'fs.committed', { transactionId: 'archive-draft', changes: [{ type: 'directory.created', id: 'archive', parentId: 'root', name: '过程归档', rect: rect(52, 622, 350, 100) }, { type: 'node.moved', id: 'draft', parentId: 'archive', name: '想法草稿.txt', expectedParentId: 'deliveries', expectedName: '想法草稿.txt' }] }, user)
emit(185000, 'layout.changed', { changes: [{ nodeId: 'draft', rect: rect(18, 48, 312, 36) }, { nodeId: 'deliveries', rect: rect(432, 122, 714, 600) }, { nodeId: 'script', rect: rect(22, 60, 300, 310) }, { nodeId: 'storyboard', rect: rect(346, 60, 346, 310) }] }, user)
emit(186000, 'fs.committed', { transactionId: 'import-sample', changes: [file('clip', 'deliveries', '色彩样片.mp4', 'clip-v1', clip, rect(22, 398, 670, 174))] }, user)
message(187000, 'user-3', 'user', '把草稿放进过程归档，再放一段已有色彩样片，后面继续剪辑。', ['draft', 'clip'])
emit(188000, 'canvas.camera.changed', { x: 600, y: 380, zoom: 1 }, user)
emit(189000, 'canvas.selection.changed', { nodeId: 'storyboard' }, user)
const segments: TimeSegment[] = [
  { id: 'idea', from: 0, to: 10000, duration: 5500, label: '提出想法', kind: 'action' },
  { id: 'wait-first', from: 10000, to: 120000, duration: 1200, label: '压缩生成等待', kind: 'wait' },
  { id: 'delivery', from: 120000, to: 125000, duration: 3500, label: '第一版交付', kind: 'action' },
  { id: 'read-script', from: 125000, to: 132000, duration: 6500, label: '阅读脚本', kind: 'action' },
  { id: 'revision', from: 132000, to: 135000, duration: 3500, label: '继续修改', kind: 'action' },
  { id: 'wait-revise', from: 135000, to: 174000, duration: 1200, label: '压缩修改等待', kind: 'wait' },
  { id: 'updated', from: 174000, to: 177000, duration: 2200, label: '版本更新', kind: 'action' },
  { id: 'read-table', from: 177000, to: 181000, duration: 6500, label: '查看分镜', kind: 'action' },
  { id: 'finish', from: 181000, to: 192000, duration: 5000, label: '整理交付', kind: 'action' },
  { id: 'hold', from: 192000, to: 192000, duration: 2500, label: '成果停留', kind: 'hold' },
]
const bundle = recorder.finish({ id: 'canvas-demo-1', title: '从一句想法，到一份看得见的交付', description: '预设创作场景，展示聊天、目录、版本与画布的交互回放。示例 Agent 的生成过程为演示编排，图片和色彩样片为已有素材。' }, segments, 192000)
bundle.presentation.featuredNodeIds = ['script', 'storyboard', 'clip']
await verifyResources(resources)
await mkdir(new URL('website/public/', root), { recursive: true })
await writeFile(new URL('website/public/demo.canvas-replay.json', root), JSON.stringify(bundle))
console.log(`Generated ${bundle.operations.length} OPs, ${Object.keys(resources).length} resources → ${fileURLToPath(new URL('website/public/demo.canvas-replay.json', root))}`)

// Two other cases use the same recorder, reducer, resource format and player.
function seed(project: string, outputDirectory: string, briefText: string, inputDirectory = '参考图') {
  const state = structuredClone(initial)
  state.nodes.root.name = project; state.nodes.deliveries.name = outputDirectory; state.nodes.references.name = inputDirectory
  state.versions['brief-v1'].resourceId = textResource(briefText)
  for (const version of Object.values(state.versions)) {
    const n = state.nodes[version.nodeId]
    version.path = n.parentId === 'root' ? n.name : state.nodes[n.parentId!].name + '/' + n.name
  }
  return state
}
function scenario(initialState: typeof initial) {
  const r = new OperationRecorder(initialState, resources, () => 0)
  const push = <K extends OperationType>(at: number, type: K, data: OperationData[K], actor = agent) => r.append(type, data, actor, { at, context: { sessionId: 'session-1' } })
  const say = (at: number, id: string, role: 'user' | 'assistant', text: string, refs: string[] = []) => { push(at, 'message.created', { id, sessionId: 'session-1', role, text, references: refs }, role === 'user' ? user : agent); push(at + 10, 'message.completed', { id, expectedRevision: 0 }, role === 'user' ? user : agent) }
  const work = (at: number, id: string, title: string, status: 'running' | 'completed', refs: string[] = []) => push(at, 'tool.updated', { tool: { id, sessionId: 'session-1', title, detail: status === 'running' ? '正在整理这次创作的文件。' : '文件已保存到项目目录。', status, references: refs } })
  const begin = (title: string) => push(0, 'session.started', { session: { id: 'session-1', provider: '示例 Agent', title, status: 'idle', activity: '准备就绪' } }, system)
  return { r, push, say, work, begin }
}
const photoInit = seed('海岸摄影选片', '选片记录', '# 摄影选片简报\n\n请整理这两张摄影参考图。我选择海岸日落作为精选。\n生成普通 CSV 选片清单和 Markdown 说明。图片使用相对路径，保留原始素材。\n', '原始照片')
const photoCsv1 = textResource('照片,状态,标签,评分,参考图\n海岸日落,待确认,海岸|暖色|黄昏,5,../原始照片/海岸日落.png\n草地花园,备选,自然|草地|柔光,4,../原始照片/草地花园.png\n', 'text/csv')
const photoCsv2 = textResource('照片,状态,标签,评分,参考图\n海岸日落,已精选,海岸|暖色|黄昏,5,../精选/海岸日落.png\n草地花园,备选,自然|草地|柔光,4,../原始照片/草地花园.png\n', 'text/csv')
const photoNote = textResource('# 海岸摄影 · 选片说明\n\n## 主片：海岸日落\n\n按照创作者的选择，将海岸日落标为精选。暖色日落与沿着海岸延伸的小路，适合作为作品集开场。\n\n## 备选：草地花园\n\n保留作为过渡画面。草地的柔和色调适合在海岸画面之后留出呼吸。\n\n## 本地交付\n\n选片清单保留为普通 CSV，照片以相对路径引用。移动照片后，同步更新清单中的路径。\n')
const p = scenario(photoInit)
p.begin('整理海岸摄影作品')
p.push(200, 'chapter.marked', { title: '看见摄影作品' }, system)
p.say(700, 'photo-user-1', 'user', '整理这两张照片，做一份选片清单。评分、状态和标签分列，照片直接在表格里预览。', ['coast', 'meadow'])
p.push(1700, 'session.status.changed', { sessionId: 'session-1', status: 'running', activity: '正在整理选片清单' })
p.work(2500, 'photo-table', '生成可看图的选片表', 'running')
p.push(25000, 'chapter.marked', { title: '照片进入选片表' }, system)
p.push(25100, 'fs.committed', { transactionId: 'photo-delivery', changes: [file('storyboard', 'deliveries', '选片表.csv', 'photo-table-v1', photoCsv1, rect(22, 58, 670, 330)), file('script', 'deliveries', '选片说明.md', 'photo-note-v1', photoNote, rect(22, 410, 670, 38))] })
p.work(25500, 'photo-table', '生成可看图的选片表', 'completed', ['storyboard', 'script'])
p.say(26000, 'photo-agent-1', 'assistant', '清单已生成。状态、标签和评分可以直接查看，照片路径指向项目里的原始文件。', ['storyboard'])
p.push(27000, 'session.status.changed', { sessionId: 'session-1', status: 'completed', activity: '选片清单已保存' })
p.push(28000, 'viewer.opened', { nodeId: 'storyboard', versionId: 'photo-table-v1' }, user)
p.push(35000, 'viewer.closed', {}, user)
p.push(36000, 'chapter.marked', { title: '让目录跟上选择' }, system)
p.say(36500, 'photo-user-2', 'user', '海岸日落是我选中的主片。移到「精选」，同步更新表格路径，其他照片保留。', ['coast', 'storyboard'])
p.push(38000, 'session.status.changed', { sessionId: 'session-1', status: 'running', activity: '正在整理精选照片' })
p.work(40000, 'photo-move', '整理精选目录与引用', 'running')
p.push(80000, 'fs.committed', { transactionId: 'photo-select', changes: [{ type: 'directory.created', id: 'selected', parentId: 'root', name: '精选', rect: rect(52, 622, 350, 100) }, { type: 'node.moved', id: 'coast', parentId: 'selected', name: '海岸日落.png', expectedParentId: 'references', expectedName: '海岸日落.png' }, file('storyboard', 'deliveries', '选片表.csv', 'photo-table-v2', photoCsv2, rect(22, 58, 670, 330), 'photo-table-v1')] })
p.push(80200, 'layout.changed', { changes: [{ nodeId: 'coast', rect: rect(18, 49, 312, 36) }] }, user)
p.work(80500, 'photo-move', '整理精选目录与引用', 'completed', ['coast', 'storyboard'])
p.say(81000, 'photo-agent-2', 'assistant', '已移入精选，文件身份保留，表格里的图片引用也已更新。回到第一版，仍能看到移动前的路径与照片。', ['coast', 'storyboard'])
p.push(82000, 'session.status.changed', { sessionId: 'session-1', status: 'completed', activity: '精选目录已整理' })
p.push(84000, 'viewer.opened', { nodeId: 'storyboard', versionId: 'photo-table-v2' }, user)
p.push(100000, 'viewer.closed', {}, user)
p.push(101000, 'canvas.selection.changed', { nodeId: 'coast' }, user)
const photoSegments: TimeSegment[] = [
 { id:'photo-idea',from:0,to:2500,duration:4000,label:'选片需求',kind:'action' },{ id:'photo-wait',from:2500,to:25000,duration:1000,label:'压缩整理等待',kind:'wait' },{ id:'photo-result',from:25000,to:35000,duration:6500,label:'看图选片',kind:'action' },{ id:'photo-choose',from:35000,to:40000,duration:4000,label:'标记精选',kind:'action' },{ id:'photo-wait2',from:40000,to:80000,duration:1000,label:'压缩整理等待',kind:'wait' },{ id:'photo-update',from:80000,to:100000,duration:7000,label:'查看目录与版本',kind:'action' },{ id:'photo-final',from:100000,to:110000,duration:3000,label:'选片成果',kind:'action' },{ id:'photo-hold',from:110000,to:110000,duration:2000,label:'成果停留',kind:'hold' }
]
const photoBundle = p.r.finish({ id:'photo-demo-1',title:'从一组照片，到一份选片清单',description:'预设摄影选片场景，展示多类型 CSV、相对路径图片、稳定文件身份与目录移动后的版本回放。' },photoSegments,110000)
photoBundle.presentation.featuredNodeIds = ['storyboard', 'script', 'coast']
await writeFile(new URL('website/public/photography.canvas-replay.json',root),JSON.stringify(photoBundle))
const codeInit = seed('摄影作品集网页', '网页源文件', '# 网页创作简报\n\n使用参考图，制作一页摄影作品集。\n交付 index.html、styles.css 与 README.md。\n不安装依赖，不运行程序；只生成普通源码文件。\n')
const html = textResource('<!doctype html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width,initial-scale=1">\n  <title>留住海岸的光</title>\n  <link rel="stylesheet" href="styles.css">\n</head>\n<body>\n  <main>\n    <p class="eyebrow">A SMALL COLLECTION OF LIGHT</p>\n    <h1>留住海岸的光。</h1>\n    <p>两张照片，一段关于自然的安静叙事。</p>\n    <section class="gallery">\n      <figure><img src="../参考图/海岸日落.png" alt="海岸日落"><figcaption>落日之后，海仍记得光。</figcaption></figure>\n      <figure><img src="../参考图/草地花园.png" alt="草地花园"><figcaption>走进一片柔软的绿。</figcaption></figure>\n    </section>\n  </main>\n</body>\n</html>\n','text/html')
const css1 = textResource(':root { color-scheme: dark; --accent: #b4c8a2; }\n* { box-sizing: border-box; }\nbody { margin: 0; background: #152019; color: #dce6d1; font: 16px/1.8 system-ui; }\nmain { max-width: 1100px; margin: auto; padding: 64px 28px; }\n.eyebrow { color: var(--accent); font-size: 11px; letter-spacing: 3px; }\nh1 { font-size: clamp(32px, 6vw, 64px); font-weight: 400; }\n.gallery { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 48px; }\nfigure { margin: 0; }\nimg { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 12px; }\nfigcaption { color: var(--accent); margin-top: 12px; font-size: 13px; }\n@media (max-width: 640px) { .gallery { grid-template-columns: 1fr; } }\n','text/css')
const css2 = textResource(resources[css1].data.replace('--accent: #b4c8a2','--accent: #d4b68b').replace('background: #152019; color: #dce6d1','background: #211c17; color: #ece1d0'),'text/css')
const readme = textResource('# 摄影作品集网页\n\n## 文件\n\n- index.html：页面结构与摄影作品。\n- styles.css：深色主题、留白和响应式画廊。\n- 参考图位于项目上一级目录，通过相对路径引用。\n\n## 查看\n\n保持当前目录结构，用浏览器打开 index.html。\n\n本次交付只写入源码文件，没有安装依赖，也没有运行程序。\n回放播放器将 HTML 和 CSS 作为可阅读源码展示。\n')
const c = scenario(codeInit);c.begin('写一个摄影作品集网页')
c.push(200,'chapter.marked',{title:'把需求交给 Agent'},system)
c.say(700,'code-user-1','user','用这两张参考图写一个简洁的摄影作品集网页。保存 HTML、CSS 和使用说明，不安装依赖，不运行程序。',['coast','meadow'])
c.push(1800,'session.status.changed',{sessionId:'session-1',status:'running',activity:'正在编写网页源码'})
c.work(3000,'code-write','编写 HTML、CSS 与说明','running')
c.push(60000,'chapter.marked',{title:'源码就是交付文件'},system)
c.push(60100,'fs.committed',{transactionId:'code-first',changes:[file('html','deliveries','index.html','html-v1',html,rect(22,58,310,314)),file('css','deliveries','styles.css','css-v1',css1,rect(356,58,336,314)),file('readme','deliveries','README.md','readme-v1',readme,rect(22,399,670,43))]})
c.work(60500,'code-write','编写 HTML、CSS 与说明','completed',['html','css','readme'])
c.say(61000,'code-agent-1','assistant','三个文件已经保存。页面用相对路径引用照片，窄屏时画廊会自动变成单列。可以直接查看源码。',['html','css','readme'])
c.push(62000,'session.status.changed',{sessionId:'session-1',status:'completed',activity:'网页源码已交付'})
c.push(63000,'viewer.opened',{nodeId:'html',versionId:'html-v1'},user)
c.push(75000,'viewer.closed',{},user)
c.push(76000,'chapter.marked',{title:'继续修改同一份文件'},system)
c.say(76500,'code-user-2','user','整体色调改成暖色，像海岸日落。只改 CSS，保留 HTML。',['css'])
c.push(78000,'session.status.changed',{sessionId:'session-1',status:'running',activity:'正在调整样式'})
c.work(80000,'code-revise','调整网页色调','running',['css'])
c.push(120000,'fs.committed',{transactionId:'code-colors',changes:[file('css','deliveries','styles.css','css-v2',css2,rect(356,58,336,314),'css-v1')]})
c.work(120500,'code-revise','调整网页色调','completed',['css'])
c.say(121000,'code-agent-2','assistant','暖色主题已更新，只修改了 CSS。HTML 和图片引用保留，两个样式版本都能打开。',['css'])
c.push(122000,'session.status.changed',{sessionId:'session-1',status:'completed',activity:'暖色主题已保存'})
c.push(123000,'viewer.opened',{nodeId:'css',versionId:'css-v2'},user)
c.push(137000,'viewer.closed',{},user)
c.push(138000,'canvas.selection.changed',{nodeId:'css'},user)
const codeSegments: TimeSegment[] = [
 {id:'code-idea',from:0,to:3000,duration:4000,label:'提出网页需求',kind:'action'},{id:'code-wait',from:3000,to:60000,duration:1200,label:'压缩编写等待',kind:'wait'},{id:'code-result',from:60000,to:63000,duration:3000,label:'源码交付',kind:'action'},{id:'code-read',from:63000,to:75000,duration:5500,label:'阅读 HTML',kind:'action'},{id:'code-request',from:75000,to:80000,duration:3500,label:'调整视觉',kind:'action'},{id:'code-wait2',from:80000,to:120000,duration:1000,label:'压缩修改等待',kind:'wait'},{id:'code-revision',from:120000,to:137000,duration:6500,label:'查看 CSS 版本',kind:'action'},{id:'code-final',from:137000,to:145000,duration:2500,label:'查看项目成果',kind:'action'},{id:'code-hold',from:145000,to:145000,duration:2000,label:'成果停留',kind:'hold'}
]
const codeBundle = c.r.finish({id:'code-demo-1',title:'从一句需求，到可阅读的网页源码',description:'预设代码交付场景，源码以文本展示，展示生成多个文件、定向修改 CSS 及查看文件版本。'},codeSegments,145000)
codeBundle.presentation.featuredNodeIds = ['html', 'css', 'readme']
await writeFile(new URL('website/public/code.canvas-replay.json',root),JSON.stringify(codeBundle))
console.log(`Generated photography (${photoBundle.operations.length} OPs) and code (${codeBundle.operations.length} OPs) cases.`)
