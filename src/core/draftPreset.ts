/**
 * Says which fields of a table describe a picture or a clip. The table plugin ships one for storyboards, and any
 * plugin can add its own as a JSON file, so a team can use its own column names without changing the application.
 */
export interface DraftPreset {
  name: string
  /** Use it for matching tables unless the user picked something else. */
  default?: boolean
  /** The table has to have one field of every group. Leave it out to offer the preset everywhere. */
  when?: string[][]
  number?: string[]
  /** Starts the name of the draft, before the number. */
  title?: string
  image?: DraftFields
  video?: DraftFields
  duration?: string[]
  ratio?: string[]
  /** Attachments in these fields are results, not references. */
  ignore?: string[]
}
/** prompt: the first of these that has content. add: further fields, written with their names. */
export interface DraftFields { prompt: string[]; add?: string[] }

const tests = new Map<string, RegExp>()
/** Field names, ignoring case and spaces around them. * stands for anything. */
export function namesField(patterns: string[] | undefined, name: string) {
  return !!patterns?.some((pattern) => {
    let test = tests.get(pattern)
    if (!test) tests.set(pattern, test = new RegExp('^' + pattern.trim().replace(/[.+^${}()|[\]\\?]/g, '\\$&').replaceAll('*', '.*') + '$', 'i'))
    return test.test(name.trim())
  })
}
export const presetFits = (preset: DraftPreset, names: string[]) => (preset.when ?? []).every((group) => names.some((name) => namesField(group, name)))

const list = (v: unknown) => Array.isArray(v) && v.length <= 100 && v.every((s) => typeof s === 'string' && !!s.trim() && s.length <= 80 && !/^\**$/.test(s.trim()))
/** What is wrong with a preset, in words. Empty when it can be used. */
export function presetProblem(value: unknown): string {
  const p = value as DraftPreset
  if (!p || typeof p !== 'object' || Array.isArray(p)) return '预设需要是一个 JSON 对象'
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 40) return 'name：需要填写名称，不超过 40 字'
  if (p.default !== undefined && typeof p.default !== 'boolean') return 'default：只能是 true 或 false'
  if (p.title !== undefined && (typeof p.title !== 'string' || p.title.length > 40)) return 'title：需要是 40 字以内的文字'
  if (p.when !== undefined && !(Array.isArray(p.when) && p.when.length <= 20 && p.when.every(list))) return 'when：需要是字段名列表的列表，例如 [["镜号"], ["画面", "提示词"]]'
  for (const key of ['number', 'duration', 'ratio', 'ignore'] as const) if (p[key] !== undefined && !list(p[key])) return key + '：需要是字段名列表'
  if (!p.image && !p.video) return '至少需要 image 或 video 中的一项'
  for (const key of ['image', 'video'] as const) {
    const part = p[key]
    if (part !== undefined && !(part && list(part.prompt) && part.prompt.length && (part.add === undefined || list(part.add)))) return key + '：需要 prompt 字段名列表，可选 add'
  }
  const known = ['name', 'description', 'default', 'when', 'number', 'title', 'image', 'video', 'duration', 'ratio', 'ignore'], extra = Object.keys(p).filter((k) => !known.includes(k))
  return extra.length ? '不认识的字段：' + extra.join('、') : ''
}
