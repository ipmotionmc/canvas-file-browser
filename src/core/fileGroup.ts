import type { Entry, MoveResult } from './types'
import { projectSeeds } from './seed'

/** A group is just a folder. The undo receipt lives only in the file history. */
export interface GroupHost {
  list(path: string): Promise<Entry[]>
  mkdir(dir: string, name: string): Promise<MoveResult>
  move(path: string, dir: string, name: string): Promise<MoveResult>
  rmdirEmpty(path: string): Promise<MoveResult>
}
export type Member = Pick<Entry, 'id' | 'path' | 'name'>
export interface FileGroup {
  parent: string
  folder: Member
  members: Member[]
}

export const parentPath = (path: string) => path.replace(/[/\\][^/\\]+[/\\]?$/, '') || '/'
function check(result: MoveResult) {
  if (!result.ok) throw Error(result.error)
  return result.path
}
function assertPresent(wanted: Member[], current: Entry[]) {
  const entries = new Map(current.map((e) => [e.path, e.id]))
  if (wanted.some((e) => entries.get(e.path) !== e.id)) throw Error('选中的文件已变化，请刷新后重选')
}

async function transfer(host: GroupHost, entries: Member[], dir: string, commit?: () => Promise<void>) {
  const moved: Member[] = []
  try {
    for (const entry of entries) {
      const path = check(await host.move(entry.path, dir, entry.name))
      moved.push({ path, name: entry.name, id: entry.id })
    }
    await commit?.()
    return moved
  } catch (error) {
    const failed: string[] = []
    for (let i = moved.length - 1; i >= 0; i--) {
      try {
        check(await host.move(moved[i].path, parentPath(entries[i].path), entries[i].name))
      } catch {
        failed.push(entries[i].name)
      }
    }
    if (failed.length) throw Error('移动中断，以下文件未能恢复原位，请检查目录：' + failed.join('、'))
    throw error
  }
}

export function groupNameError(name: string) {
  const value = name.trim()
  if (!value) return '请输入文件夹名称'
  if (value.startsWith('.')) return '文件夹名称不能以点开头'
  if (value.length > 255) return '文件夹名称最多 255 个字符'
  const invalid = name.match(/[\\/:*?"<>|]/)
  if (invalid) return '文件夹名称不能包含「' + invalid[0] + '」'
  if (/[\x00-\x1f]/.test(name)) return '文件夹名称不能包含控制字符'
  return ''
}

export async function groupEntries(host: GroupHost, selected: Entry[], name: string): Promise<FileGroup> {
  if (new Set(selected.map((file) => file.path)).size < 2) throw Error('请至少选择两项')
  const parent = parentPath(selected[0].path)
  if (selected.some((e) => parentPath(e.path) !== parent)) throw Error('请在同一文件夹内选取要打组的项目')
  const error = groupNameError(name)
  if (error) throw Error(error)
  const members = await selectedMembers(host, selected, parent)
  const path = check(await host.mkdir(parent, name.trim()))
  try {
    const folder = (await host.list(parent)).find((e) => e.path === path && e.kind === 'dir')
    if (!folder) throw Error('找不到新建的文件夹')
    return { parent, folder, members: await transfer(host, members, path) }
  } catch (error) {
    await host.rmdirEmpty(path).catch(() => {})
    throw error
  }
}

export async function selectedMembers(host: GroupHost, selected: Entry[], parent: string) {
  const files = await host.list(parent)
  const visible = projectSeeds(files)
  assertPresent(selected, visible)
  const current = new Map(visible.map((e) => [e.path, e]))
  const names = new Map(files.map((e) => [e.name, e]))
  const members = new Map<string, Member>()
  for (const e of selected) {
    const item = current.get(e.path)!
    if (['preparing', 'running', 'submitted', 'interrupted'].includes(item.seed?.state ?? ''))
      throw Error('请等待生成任务结束后再移动种子')
    if (item.seedSlot?.id !== e.seedSlot?.id) throw Error('生成记录已变化，请重新选择')
    members.set(item.path, item)
    if (item.seedSlot) members.set(item.seedSlot.path, item.seedSlot)
    const schema = /\.(csv|tsv)$/i.test(item.name) && names.get(item.name + '.schema.json')
    if (schema && schema.kind === 'file') members.set(schema.path, schema)
  }
  return [...members.values()]
}

export async function moveMembers(
  host: GroupHost,
  members: Member[],
  from: string,
  dest: string,
  commit?: () => Promise<void>
) {
  if (members.some(m => dest === m.path || dest.startsWith(m.path + '/') || dest.startsWith(m.path + '\\')))
    throw Error('不能移入自己或自己的子目录')
  const [existing, contents] = await Promise.all([host.list(dest), host.list(from)])
  assertPresent(members, contents)
  const names = new Set(existing.map((e) => e.name))
  if (members.some((e) => names.has(e.name))) throw Error('目标目录存在同名文件，未移动任何项目')
  return transfer(host, members, dest, commit)
}

export async function undoGroup(host: GroupHost, group: FileGroup, commit?: () => Promise<void>) {
  const { folder, members, parent } = group
  assertPresent([folder], await host.list(parent))
  await moveMembers(host, members, folder.path, parent, commit)
  // Leave the folder intact if it has gained files, notes or a saved layout.
  return await host.rmdirEmpty(folder.path).then(
    (r) => r.ok,
    () => false
  )
}
