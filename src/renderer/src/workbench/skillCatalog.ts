/// <reference types="vite/client" />
import { create } from 'zustand'
import { readSkillDocument } from '@core/skillDocument'
import { byOrder, officialSkill, type Skill, type SkillDraft, type SkillInfo } from '@core/skills'
import { translate } from '../preferences/translate'
import { usePreferences } from '../preferences/store'
import { desktop } from '../sources/runtime'
import { confirmed } from '../ui/confirm'
import { toast } from '../ui/ops'

// The client reads its skills from folders, so these are for the web version, and until the first list is there.
const files: Record<string, string> = import.meta.glob('../../../../skills/*/SKILL.md', { query: '?raw', import: 'default', eager: true })
const bundled: SkillInfo[] = Object.entries(files)
  .map(([path, text]) => ({ ...officialSkill(readSkillDocument(text, path.split('/').at(-2)!)), scope: 'builtin' as const, files: [] })).sort(byOrder)

/** Where the web version keeps a person's skills, and where the client did before they were folders. */
const personalSkillsKey = 'workbench.personal-skills.v1'
function personalSkills(): SkillInfo[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(personalSkillsKey) ?? '[]')
    return Array.isArray(list)
      ? list.filter((s) => s?.group === '我的' && !s.capture && [s.id, s.title, s.summary, s.instructions].every((v) => typeof v === 'string'))
          .map((s: Skill) => ({ ...s, scope: 'user', files: [] }))
      : []
  } catch {
    return []
  }
}

export const useSkills = create<{ list: SkillInfo[] }>(() => ({ list: desktop ? bundled : [...personalSkills(), ...bundled] }))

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
export async function loadSkills() {
  if (!desktop) return useSkills.setState({ list: [...personalSkills(), ...bundled] })
  const mine = ++asked
  await move()
  const list = await window.desktop.skills.list()
  // A slower answer from before the project changed must not win.
  if (mine === asked) useSkills.setState({ list })
}

if (desktop) window.desktop.skills.onChange(() => void loadSkills().catch(() => {}))

const keep = (list: SkillInfo[]) => {
  try { localStorage.setItem(personalSkillsKey, JSON.stringify(list)) } catch { throw Error('无法保存，请检查本机存储空间') }
}
export async function saveSkill(draft: SkillDraft) {
  if (desktop) await window.desktop.skills.save(draft)
  else keep([{ ...draft, id: draft.id ?? crypto.randomUUID(), group: '我的', scope: 'user', files: [] }, ...personalSkills().filter((s) => s.id !== draft.id)])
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
export const plain = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
