import { parseDocument, stringify } from 'yaml'
import type { Skill } from './skills'

export const maxSkillBytes = 160 * 1024
/** As much as a turn takes along. A skill with more to say puts it into files beside it. */
export const maxSkillText = 48_000
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

// Import only the instruction document. A package cannot declare host privileges,
// executable callbacks, or a built-in skill identity through its frontmatter.
export function readSkillDocument(text: string, id: string): Skill {
  if (new TextEncoder().encode(text).length > maxSkillBytes) throw Error('SKILL.md 超过 160 KB，请把资料拆到同一文件夹的其他文件里')
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(source)
  if (!match) throw Error('请导入含有 YAML 文件头的 SKILL.md')
  const document = parseDocument(match[1], { schema: 'core', prettyErrors: false })
  if (document.errors.length || document.warnings.length) throw Error('技能文件头格式错误，请检查 YAML')
  let data: unknown
  try {
    data = document.toJS({ maxAliasCount: 0 })
  } catch {
    throw Error('文件头不支持 YAML 引用')
  }
  const { name, description, metadata } = (data ?? {}) as Record<string, unknown>
  if (typeof name !== 'string' || !slug.test(name) || name.length > 64)
    throw Error('name 需为 1 至 64 个小写字母、数字或连字符')
  if (typeof description !== 'string' || !description.trim() || description.length > 1024)
    throw Error('请提供不超过 1024 字的 description')
  const instructions = source.slice(match[0].length).trim()
  if (!instructions || instructions.length > maxSkillText) throw Error('技能说明需为 1 至 ' + maxSkillText + ' 字，更长的资料请放进同一文件夹的其他文件')
  const label = (metadata as Record<string, unknown> | null)?.['display-name']
  return {
    id,
    group: '我的',
    slug: name,
    title: typeof label === 'string' && label.trim() && label.length <= 64 ? label.trim() : name,
    summary: description.trim(),
    instructions,
  }
}

/** A name for a new skill's folder. Most titles are not in Latin letters. */
export const skillName = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '')

export function writeSkillDocument(skill: Pick<Skill, 'title' | 'summary' | 'instructions' | 'slug'>, name = skill.slug || skillName(skill.title) || 'my-skill') {
  const label = skill.title.trim()
  const header = stringify(
    { name, description: skill.summary.trim() || label, metadata: { 'display-name': label } },
    { lineWidth: 0 }
  )
  return '---\n' + header + '---\n\n' + skill.instructions.trim() + '\n'
}

/** Changes what was edited and leaves the rest of the header as its author wrote it. */
export function editSkillDocument(text: string, skill: Pick<Skill, 'title' | 'summary' | 'instructions'>) {
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))
  if (!match) throw Error('技能文件头格式错误，请检查 YAML')
  const document = parseDocument(match[1], { schema: 'core' }), before = readSkillDocument(text, '')
  if (skill.title.trim() !== before.title) document.setIn(['metadata', 'display-name'], skill.title.trim())
  if (skill.summary.trim() && skill.summary.trim() !== before.summary) document.set('description', skill.summary.trim())
  return '---\n' + document.toString({ lineWidth: 0 }) + '---\n\n' + skill.instructions.trim() + '\n'
}
