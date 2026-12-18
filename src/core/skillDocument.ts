import { parseDocument, stringify } from 'yaml'
import type { Skill } from './skills'

export const maxSkillBytes = 96 * 1024
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

// Import only the instruction document. A package cannot declare host privileges,
// executable callbacks, or a built-in skill identity through its frontmatter.
export function readSkillDocument(text: string, id: string): Skill {
  if (new TextEncoder().encode(text).length > maxSkillBytes) throw Error('技能文件超过 96 KB')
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
  if (!instructions || instructions.length > 16000) throw Error('技能说明需为 1 至 16000 字')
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

export function writeSkillDocument(skill: Skill) {
  const label = skill.title.trim()
  const normalized = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  const name = skill.slug || normalized || 'canvas-' + skill.id
  const header = stringify(
    { name, description: skill.summary.trim() || label, metadata: { 'display-name': label } },
    { lineWidth: 0 }
  )
  return '---\n' + header + '---\n\n' + skill.instructions.trim() + '\n'
}
