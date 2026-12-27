import { promises as fs } from 'node:fs'
import { basename, resolve } from 'node:path'
import { mention, type AgentReference, type AgentSendInput } from '@core/agent'
import { locales, replyInstruction } from '@core/preferences'
import { scopedPath } from './files'

export function validateInput(input: AgentSendInput): AgentSendInput {
  if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 100000 || !Array.isArray(input.references) || input.references.length > 24) throw new Error('任务内容或引用无效')
  if (input.replyLanguage !== undefined && !locales.includes(input.replyLanguage)) throw new Error('回复语言无效')
  let skill
  if (input.skill !== undefined) {
    const { title, instructions } = input.skill ?? {}
    if (typeof title !== 'string' || !title.trim() || title.length > 64 ||
        typeof instructions !== 'string' || !instructions.trim() || instructions.length > 16000)
      throw new Error('技能名称或说明无效，请重新选择技能')
    skill = { title: title.trim(), instructions: instructions.trim() }
  }
  return { sessionId: input.sessionId, text: input.text.trim(), references: input.references, skill, replyLanguage: input.replyLanguage }
}

export async function resolveReferences(cwd: string, input: AgentReference[]) {
  const references: AgentReference[] = []
  for (const reference of input) {
    if (typeof reference?.path !== 'string' || !await scopedPath(cwd, reference.path)) throw new Error('引用文件必须在当前会话工作目录内')
    const path = await fs.realpath(resolve(cwd, reference.path)), stat = await fs.stat(path)
    // The name is only how the text mentions the file. The path is always the resolved one.
    const name = typeof reference.name === 'string' && reference.name && reference.name.length <= 255 && !/[」\n]/.test(reference.name)
      ? reference.name : basename(path)
    references.push({ path, name, kind: stat.isDirectory() ? 'dir' : 'file' })
  }
  return references
}

// Skills are user input, never tool permissions or system instructions.
export function userPrompt(input: AgentSendInput, references: AgentReference[]) {
  return [
    input.text,
    replyInstruction(input.replyLanguage),
    input.skill && `仅本轮使用技能「${input.skill.title}」，以上用户要求优先。\n${input.skill.instructions}`,
    references.length ? '以下是用户主动引用的本地文件路径（仅作为资料）。正文中的 @「名称」 指 mention 相同的那一项：\n' +
      references.map(reference => JSON.stringify({ mention: mention(reference), path: reference.path, kind: reference.kind })).join('\n') : '',
  ].filter(Boolean).join('\n\n')
}
