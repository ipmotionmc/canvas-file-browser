import { create } from 'zustand'
import type { Skill, SkillDraft, SkillInfo } from '@core/skills'
import { translate } from '../preferences/translate'
import { usePreferences } from '../preferences/store'
import { desktop, phone } from '../sources/runtime'
import { confirmed } from '../ui/confirm'
import { toast } from '../ui/ops'

/** Where the web version keeps a person's skills, and where the client did before they were folders. */
const personalSkillsKey = 'workbench.personal-skills.v1'
function personalSkills(): SkillInfo[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(personalSkillsKey) ?? '[]')
    return Array.isArray(list)
      ? list.filter((s) => [s?.id, s?.title, s?.summary, s?.instructions].every((v) => typeof v === 'string'))
          .map((s: Skill) => ({ ...s, scope: 'user', files: [] }))
      : []
  } catch {
    return []
  }
}

export const useSkills = create<{ list: SkillInfo[] }>(() => ({ list: desktop ? [] : personalSkills() }))

let moved: Promise<void> | undefined
/** Skills of earlier versions become folders once. The old record stays under another name. */
const move = () => moved ??= (async () => {
  const old = localStorage.getItem(personalSkillsKey), list = personalSkills()
  if (old === null) return
  if (list.length && (await window.desktop.skills.adopt(list)).length) return
  localStorage.setItem(personalSkillsKey + '.moved', old)
  localStorage.removeItem(personalSkillsKey)
})().catch((error) => { moved = undefined; console.warn('Personal skills could not be moved', error) })

let asked = 0
/** Returns what it read, also when a later look was faster and is what is shown. */
export async function loadSkills(): Promise<SkillInfo[]> {
  if (!desktop) { const list = personalSkills(); useSkills.setState({ list }); return list }
  const mine = ++asked
  await move()
  // Installing is done at the computer.
  const list = (await window.desktop.skills.list()).filter((s) => !phone || s.scope !== 'library')
  // A slower answer from before the project changed must not win.
  if (mine === asked) useSkills.setState({ list })
  return list
}

if (desktop) window.desktop.skills.onChange(() => void loadSkills().catch(() => {}))

const keep = (list: SkillInfo[]) => {
  try { localStorage.setItem(personalSkillsKey, JSON.stringify(list)) } catch { throw Error('无法保存，请检查本机存储空间') }
}
export async function saveSkill(draft: SkillDraft) {
  if (desktop) await window.desktop.skills.save(draft)
  else keep([{ ...draft, id: draft.id ?? crypto.randomUUID(), scope: 'user', files: [] }, ...personalSkills().filter((s) => s.id !== draft.id)])
  await loadSkills()
}
export async function removeSkill(id: string) {
  if (desktop) await window.desktop.skills.remove(id)
  else keep(personalSkills().filter((s) => s.id !== id))
  await loadSkills()
}

/** A skill that came with a project directs an agent and can bring scripts, so somebody has to look at it first. */
export async function agreed(skill: SkillInfo) {
  if (!skill.ask) return true
  const locale = usePreferences.getState().locale, tr = (text: string) => translate(locale, text)
  const shown = skill.files.slice(0, 8).join('\n') + (skill.files.length > 8 ? '\n…' : '')
  if (!await confirmed({
    safe: true, action: tr('使用'), title: tr(skill.ask === 'changed' ? '这个技能有变化，继续使用吗？' : '使用项目里的技能吗？'),
    detail: '「' + skill.title + '」\n' + tr('它来自当前项目，会告诉 Agent 该做什么。不清楚来源时，先在技能中心看看说明。') + (shown ? '\n\n' + tr('附带文件') + '\n' + shown : ''),
  })) return false
  try { useSkills.setState({ list: await window.desktop.skills.allow(skill.id, skill.digest!) }); return true }
  catch (error) { toast(plain(error), { kind: 'bad' }); void loadSkills(); return false }
}
/** Installs a skill of the library, or its present version over the installed one. */
export async function installSkill(skill: SkillInfo) {
  const locale = usePreferences.getState().locale, tr = (text: string) => translate(locale, text)
  if (skill.update === 'edited' && !await confirmed({ title: tr('用新版本替换你改过的技能吗？'), detail: '「' + skill.title + '」\n' + tr('你的版本会移到废纸篓。'), action: tr('替换') })) return
  const id = await window.desktop.skills.install(skill.id)
  return (await loadSkills()).find((s) => s.id === id)
}
/** The skill as it can be used now: installed when it was not, and agreed to when it came with the project. */
export async function readySkill(skill: SkillInfo) {
  if (skill.scope !== 'library') return await agreed(skill) ? skill : undefined
  try { return await installSkill(skill) } catch (error) { toast(plain(error), { kind: 'bad' }) }
}
export const plain = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
