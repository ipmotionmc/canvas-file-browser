import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { AGENT_LABELS, agentBusy, type AgentMessage, type AgentSession } from '@core/agent'
import type { CanvasActor, CanvasOp } from '@core/canvasOps'
import { NOTE_COLORS, noteBox, noteIdOf, noteName, sectionOf } from '@core/canvasNotes'
import { overlapping, type CanvasItem } from '@core/canvasArrange'
import { scopedPath } from '../agents/files'
import type { HostedTools } from '../agents/hostedTools'
import type { CanvasService, CanvasStep } from './service'

const path = z.string().min(1).max(1000)
const lookSchema = z.strictObject({
  path: path.optional().describe('Folder to look at, relative to the working directory. "." is the working directory. Leave out for what the user has on screen.'),
  picture: z.boolean().optional().describe('Default true. false returns only names and boxes.'),
  sheet: z.boolean().optional().describe('With path: instead of the canvas, the folder\'s pictures and videos side by side in the same size, each with its name. Use it to sort by what is on them.'),
  from: z.number().int().min(0).optional().describe('sheet: skip this many pictures. One sheet has up to 40.'),
})
const stepSchema = z.strictObject({
  action: z.enum(['arrange', 'place', 'section', 'text', 'erase', 'group', 'move', 'ungroup', 'rename', 'show', 'undo']),
  path: path.optional().describe('arrange, ungroup: a folder. rename: the item. section, text, erase, or place with notes only: the folder they are in, default the working directory.'),
  items: z.array(path).min(1).max(500).optional().describe('place, group, move, show: files or folders. section: what the area goes around.'),
  clusters: z.array(z.array(path).min(1)).min(1).max(40).optional().describe('arrange: names that belong together, in reading order. Each cluster gets rows of its own. Whatever is left out follows below.'),
  titles: z.array(z.string().max(120)).max(40).optional().describe('arrange: a title for each cluster, in the same order. A titled cluster becomes an area with a frame. "" for none.'),
  notes: z.array(z.string().min(1).max(70)).min(1).max(100).optional().describe('place, erase: ids of areas or texts, such as "#n12ab34c". Placing an area moves what is inside along.'),
  note: z.string().min(1).max(70).optional().describe('section, text: change this one instead of adding one. Only what you pass changes.'),
  text: z.string().max(2000).optional().describe('section: the title. text: the words, may have several lines.'),
  color: z.enum(NOTE_COLORS).optional().describe('section, text: text with a color looks like a sticky note.'),
  size: z.number().min(4).max(400).optional().describe('section, text: letter height in folder units. The default is readable when the folder fills the screen.'),
  by: z.enum(['name', 'time', 'type']).optional().describe('arrange: order of what no cluster names. Default name.'),
  columns: z.number().int().min(1).max(20).optional().describe('arrange: items per row. By default as many as stay readable.'),
  x: z.number().min(-1e6).max(1e6).optional().describe('place, text: left edge (of the items together), in the units canvas_look returns. A text on top of a picture stays with that picture.'),
  y: z.number().min(-1e6).max(1e6).optional().describe('place, text: top edge.'),
  width: z.number().min(4).max(1e6).optional().describe('place: new width of the items together. Proportions stay. text: lines break at this width.'),
  beside: path.optional().describe('place, text: next to this item, or the id of an area or text, instead of at x and y.'),
  side: z.enum(['right', 'left', 'above', 'below']).optional().describe('place, text: which side of beside. Default right.'),
  to: path.optional().describe('move: the folder to move into. It is created when missing.'),
  name: z.string().min(1).max(200).optional().describe('group: name of the new folder. rename: the new name.'),
})
const editSchema = z.strictObject({ steps: z.array(stepSchema).min(1).max(40) })

export const CANVAS_TOOLS = ['canvas_look', 'canvas_edit']
export const canvasTool = (title?: string) => CANVAS_TOOLS.includes(title?.replace(/^mcp__canvas_media__/, '') ?? '')
/** All that every conversation carries. How to use the tools is told when they are used. */
export const CANVAS_INSTRUCTIONS = '用户在对话右侧看着一块画布，上面摆着当前项目的文件夹和文件；说「画布」「右边」「这几张」「排一下」时指的是它。需要看它的样子或用户选中了什么，用 canvas_look；调整摆放、归类素材、写分区标题和标注，用 canvas_edit。写代码、改内容和运行命令照常直接操作文件，画布会自动更新。'
const GUIDE = [
  '位置和大小只能用 canvas_edit 改，不要自己改布局文件。整理完再看一次，确认没有互相遮挡、分组清楚。',
  '只要求整理时，只改摆放（arrange、place），文件路径不变。用户要求归类、分文件夹时才用 group、move 改变真实目录；移动素材用它而不是 mv，能保留位置和生成记录，也能撤销。移动前确认表格、文档或代码有没有按相对路径引用这些文件，有就一并更新。源代码的目录结构不按画布整理。',
  '不要主动重排用户已经摆好的内容，只整理用户指定的，或你自己新增的。只调几项时用 place 精确改位置和宽度，不要为此 arrange 整个文件夹。',
  '用户想分类又没说要文件夹时，用 arrange 的 clusters 加 titles 分成带标题的分区，不动文件；补标题用 section，说明、批注和故事板旁白用 text。标题几个字即可，用用户的语言。用户写在画布上的文字是给你看的要求或备注，不要改动或删除，除非用户要求。',
  '用户和其他 agent 可能同时在操作。提示别人刚改过同一处时，先重新查看，尊重别人的改动。用户不满意时用 undo 撤销你上一次整理。',
]

export interface CanvasStepRow extends Pick<AgentMessage, 'title' | 'text' | 'state'> { image?: string }
export interface CanvasScope { session: AgentSession; signal: AbortSignal; report(id: string, row: CanvasStepRow): void }
export interface CanvasTools {
  tools(scope: CanvasScope): HostedTools['tools']
  /** What the user has in front of them as a turn starts, in a line for the prompt. */
  context(session: AgentSession, signal: AbortSignal): Promise<string>
}

const round = (n: number) => Math.round(n * 10) / 10
const SHOWN = 240
const ago = (at: number) => { const s = Math.round((Date.now() - at) / 1000); return s < 60 ? s + ' 秒前' : s < 3600 ? Math.round(s / 60) + ' 分钟前' : new Date(at).toLocaleString('zh-CN') }

export function canvasTools(canvas: CanvasService, sessions: () => AgentSession[]): CanvasTools {
  const actorOf = (s: AgentSession): CanvasActor => ({ kind: 'agent', id: s.id, name: s.title || AGENT_LABELS[s.provider] })
  const from = (session: AgentSession) => (p: string) => relative(session.cwd, p).split(sep).join('/') || '.'
  const inside = async (session: AgentSession, value: string) => {
    const full = resolve(session.cwd, value)
    if (relative(session.cwd, full).split(sep).some(part => part.startsWith('.') && part !== '.') || !await scopedPath(session.cwd, full)) throw Error(`「${value}」不在当前工作目录内，或是隐藏文件`)
    return full
  }
  const describe = (ops: CanvasOp[]) => ops.slice(-12).map(op => ({ by: op.actor.name, when: ago(op.at), did: op.text, paths: op.paths.slice(0, 8) }))

  return {
    async context(session, signal) {
      await canvas.join(actorOf(session))
      const state = await canvas.state(signal)
      if (!state) return ''
      const rel = from(session)
      const facts = {
        ...(state.viewing && rel(state.viewing) !== '.' && { viewing: rel(state.viewing) }),
        ...(state.selected.length && { selected: state.selected.slice(0, 40).map(rel), ...(state.selected.length > 40 && { selectedCount: state.selected.length }) }),
        ...(state.preview && { opened: rel(state.preview) }),
      }
      return Object.keys(facts).length ? '用户此刻的画布（仅作背景，路径相对于工作目录。「这个」「这几张」通常指 selected 或 opened，与要求无关时忽略）：' + JSON.stringify(facts) : ''
    },

    tools({ session, signal, report }) {
      const actor = () => actorOf(session), rel = from(session)
      let guided = false
      const row = (id: string, state: AgentMessage['state'], title: string, text: string, image?: string) => { if (!signal.aborted) report(id, { title, text, state, image }) }
      const run = (title: string, work: (id: string) => Promise<{ success: boolean; text: string; image?: string }>) => async () => {
        const id = 'canvas-' + randomUUID()
        try { return await work(id) }
        catch (error) {
          const text = signal.aborted ? '任务已停止' : error instanceof z.ZodError ? '参数无效：' + error.issues.slice(0, 3).map(i => i.path.join('.') + ' ' + i.message).join('；')
            : error instanceof Error ? error.message : '画布操作失败'
          row(id, 'failed', title, text)
          canvas.announce({ actor: actor(), state: 'failed', paths: [], text })
          return { success: false, text: JSON.stringify({ error: text }) }
        }
      }
      return {
        canvas_look: {
          description: 'See the canvas next to this conversation: a screenshot plus the name and box [x, y, width, height] of every item in a folder, what overlaps, what the user is viewing and has selected, and what other people or agents changed since you last looked. Boxes are in the units of that folder, not pixels. The user\'s own view does not move.',
          schema: lookSchema,
          call: input => run('查看画布', async id => {
            const args = lookSchema.parse(input), wanted = args.path === undefined ? undefined : await inside(session, args.path)
            if (wanted && !(await fs.stat(wanted)).isDirectory()) throw Error('请给出文件夹。要看文件内容，直接读取文件')
            row(id, 'running', '查看画布' + (wanted && wanted !== session.cwd ? ' · ' + basename(wanted) : ''), '')
            const state = await canvas.state(signal)
            const viewing = state?.viewing && await scopedPath(session.cwd, state.viewing) ? state.viewing : undefined
            const path = wanted ?? viewing ?? session.cwd
            canvas.announce({ actor: actor(), state: 'working', paths: [path], text: '查看' })
            const folder = await canvas.folder(path, false, signal), news = await canvas.news(actor())
            const sheet = !!args.sheet, from = args.from ?? 0
            let picture: Awaited<ReturnType<CanvasService['picture']>> | undefined, missing: string | undefined
            if (args.picture !== false) try { picture = await (sheet ? canvas.sheet(path, from, signal) : canvas.picture(wanted, signal)) } catch (error) { missing = (error as Error).message }
            signal.throwIfAborted()
            const line = (i: CanvasItem) => ({ name: i.name + (i.kind === 'dir' ? '/' : ''), ...(i.kind === 'file' && { type: i.type }), ...(i.count !== undefined && { count: i.count }), ...(i.state && { generation: i.state }), ...(!folder.view.grouping && { box: [i.x, i.y, i.w, i.h].map(round) }) })
            const others = sessions().filter(s => s.id !== session.id && s.projectRoot === session.projectRoot && agentBusy(s.status))
            const notes = Object.entries(folder.view.notes ?? {}).slice(0, 120)
            const overlaps = folder.view.grouping ? [] : overlapping(folder.items)
            const result = {
              ...(!guided && { guide: GUIDE }),
              folder: rel(path),
              frame: [folder.frame.x, folder.frame.y, folder.frame.w, folder.frame.h].map(round),
              items: folder.items.slice(0, SHOWN).map(line),
              ...(folder.items.length > SHOWN && { omitted: folder.items.length - SHOWN }),
              ...(folder.view.grouping && { note: `共 ${folder.items.length} 个文件，画布按月份自动分组，没有单独的位置。要整理就用 move 或 group 分到子文件夹；完整文件名可以自己列目录` }),
              ...(folder.guessed && { note: '画布没有打开，未保存过位置的项目没有准确坐标' }),
              ...(notes.length && { notes: notes.map(([id, n]) => ({ id: noteName(id), kind: n.kind, text: n.text, ...(n.color && { color: n.color }), box: [n.x, n.y, n.width, n.height].map(round),
                ...(n.kind === 'section' && { inside: folder.items.filter(i => sectionOf(folder.view.notes, i) === id).map(i => i.name) }) })) }),
              ...(overlaps.length && { overlapping: overlaps }),
              ...(state && { user: { viewing: state.viewing && rel(state.viewing), selected: state.selected.slice(0, 40).map(rel), ...(state.preview && { opened: rel(state.preview) }), ...(state.surface !== 'canvas' && { surface: state.surface }) } }),
              ...(others.length && { otherAgents: others.map(s => ({ name: s.title, folder: rel(s.cwd) })) }),
              ...(news.length && { changedByOthers: describe(news) }),
              ...(sheet && picture && { sheet: { names: picture.shown.map(s => basename(s.path)), total: picture.total, ...(from + picture.shown.length < picture.total! && { next: from + picture.shown.length }) } }),
              ...(!sheet && picture && { picture: { of: wanted ? rel(wanted) : '用户屏幕上的画布', size: [picture.width, picture.height], pixels: picture.shown.slice(0, 60).map(s => [rel(s.path), ...[s.x, s.y, s.w, s.h].map(Math.round)]) } }),
              ...(missing && { picture: '没有截图：' + missing }),
            }
            guided = true
            row(id, 'completed', '查看画布 · ' + (wanted ? basename(wanted) : '当前画面'), `${folder.items.length} 项`, picture?.data)
            canvas.announce({ actor: actor(), state: 'done', paths: [path], text: '查看' })
            return { success: true, text: JSON.stringify(result), image: picture?.data }
          })(),
        },
        canvas_edit: {
          description: 'Arrange the canvas and sort files on it. Steps run in order and can be undone together. arrange lays out a whole folder in rows and is the usual way to tidy up; place moves or resizes some items; section puts a titled area around items, text writes a remark or caption, erase removes either; none of these touch the files. group puts items into a new folder, move into another one, ungroup dissolves a folder, rename renames: these change the real files and take their generation records along. show moves the user\'s view to items, only when they want to see something. undo takes back your last edit. Look again afterwards to check the result.',
          schema: editSchema,
          call: input => run('整理画布', async id => {
            const { steps } = editSchema.parse(input)
            row(id, 'running', '整理画布', '')
            const planned: CanvasStep[] = [], shown: string[] = []
            const need = <T,>(value: T | undefined, action: string, field: string): T => { if (value === undefined) throw Error(`${action} 需要 ${field}`); return value }
            const all = (values: string[]) => Promise.all([...new Set(values)].map(v => inside(session, v)))
            const own = (p: string) => { if (p === session.cwd) throw Error('不能移动或改名当前工作目录'); return p }
            const noteId = (id: string) => { if (!noteIdOf(id)) throw Error(`「${id}」不是标注的 id，请用 canvas_look 返回的 #…`); return id }
            const folderOf = (s: { path?: string }) => s.path === undefined ? session.cwd : inside(session, s.path)
            const next = async (beside: string | undefined, dir: string) => {
              if (beside === undefined || noteIdOf(beside)) return beside
              const path = await inside(session, beside)
              if (dirname(path) !== dir) throw Error('beside 必须在同一个文件夹里')
              return basename(path)
            }
            const named = (s: z.infer<typeof stepSchema>) => {
              if (s.titles && s.titles.length !== (s.clusters?.length ?? 0)) throw Error('titles 要与 clusters 一一对应')
              return s.clusters?.map((c, i) => ({ items: c.map(n => basename(n)), title: s.titles?.[i]?.trim().replace(/\s+/g, ' ') || undefined }))
            }
            let back = false
            for (const s of steps) {
              if (s.action === 'undo') { back = true; continue }
              if (s.action === 'show') { shown.push(...await all(need(s.items, 'show', 'items'))); continue }
              if (s.action === 'arrange') planned.push({ action: 'arrange', path: await inside(session, need(s.path, 'arrange', 'path')), by: s.by, columns: s.columns,
                // Names or paths: both say which child is meant.
                clusters: named(s) })
              else if (s.action === 'place') {
                if (s.x === undefined && s.y === undefined && s.width === undefined && !s.beside) throw Error('place 需要 x、y、width 或 beside')
                const files = s.items ? await all(s.items) : [], dir = files.length ? dirname(files[0]) : await folderOf(s)
                const items = [...files, ...(s.notes ?? []).map(id => join(dir, noteId(id)))]
                if (!items.length) throw Error('place 需要 items 或 notes')
                planned.push({ action: 'place', items, to: { x: s.x, y: s.y, width: s.width, side: s.side, beside: await next(s.beside, dir) } })
              }
              else if (s.action === 'section' || s.action === 'text') {
                const items = s.action === 'section' && s.items ? await all(s.items) : [], path = items.length ? dirname(items[0]) : s.beside && !noteIdOf(s.beside) && !s.path ? dirname(await inside(session, s.beside)) : await folderOf(s)
                if (items.some(p => dirname(p) !== path)) throw Error('这些项目不在同一个文件夹里，请分开操作')
                planned.push({ action: s.action, path, items, words: { note: s.note && noteId(s.note), text: s.text, color: s.color, size: s.size, ...(s.action === 'text' && { x: s.x, y: s.y, width: s.width, side: s.side, beside: await next(s.beside, path) }) } })
              }
              else if (s.action === 'erase') planned.push({ action: 'erase', path: await folderOf(s), notes: need(s.notes ?? (s.note ? [s.note] : undefined), 'erase', 'notes').map(noteId) })
              else if (s.action === 'group') planned.push({ action: 'group', items: (await all(need(s.items, 'group', 'items'))).map(own), name: need(s.name, 'group', 'name') })
              else if (s.action === 'move') planned.push({ action: 'move', items: (await all(need(s.items, 'move', 'items'))).map(own), to: await inside(session, need(s.to, 'move', 'to')) })
              else if (s.action === 'ungroup') planned.push({ action: 'ungroup', path: own(await inside(session, need(s.path, 'ungroup', 'path'))) })
              else planned.push({ action: 'rename', path: own(await inside(session, need(s.path ?? s.items?.[0], 'rename', 'path'))), name: need(s.name, 'rename', 'name') })
            }
            if (back) {
              if (planned.length) throw Error('undo 请单独使用')
              const latest = canvas.latest(actor())
              if (!latest) throw Error('没有可以撤销的整理')
              const { skipped } = await canvas.undo(latest, actor())
              const text = '已撤销上一次整理' + (skipped ? `，${skipped} 处之后又被改过，保持不变` : '')
              row(id, 'completed', '整理画布 · 撤销', text)
              canvas.announce({ actor: actor(), state: 'done', paths: [], text: '撤销' })
              return { success: true, text: JSON.stringify({ done: text }) }
            }
            const result = planned.length ? await canvas.edit(actor(), session.cwd, planned, signal) : { done: [], failed: undefined, batch: undefined, paths: [], covered: [], larger: [] }
            const news = await canvas.news(actor()), text = (result.done[0] ?? '') + (result.done.length > 1 ? `，共 ${result.done.length} 步` : '')
            row(id, result.failed ? 'failed' : 'completed', '整理画布' + (result.done.length === 1 ? ' · ' + result.done[0] : ''), [...result.done, result.failed].filter(Boolean).join('\n'))
            canvas.announce({ actor: actor(), state: result.failed ? 'failed' : 'done', paths: result.paths, text: text || '定位', batch: result.batch, ...(shown.length && !result.failed && { show: shown }) })
            return { success: !result.failed, text: JSON.stringify({
              done: result.done, ...(result.failed && { failedStep: result.done.length + 1, error: result.failed, ...(result.done.length && { note: '前面的步骤已生效，可用 undo 撤销' }) }),
              ...(result.larger.length && { grew: result.larger.map(rel), hint: '这些文件夹变高了，看一下上一级，确认没有盖住旁边的内容' }),
              ...(result.covered.length && { nowOverlapping: result.covered }),
              ...(news.length && { changedByOthers: describe(news) }),
            }) }
          })(),
        },
      }
    },
  }
}
