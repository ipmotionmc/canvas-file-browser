/// <reference types="vite/client" />
import storyboard from '../../../../docs/skills/storyboard-production/SKILL.md?raw'
import { readSkillDocument } from '@core/skillDocument'
import { builtins, type Skill } from '@core/skills'

// Desktop availability is declared by the app, never by imported frontmatter.
const production: Skill = {
  ...readSkillDocument(storyboard, 'production'),
  group: '创作',
  output: '视频',
  attach: true,
}

export const applicationSkills = [...builtins, production]

export const personalSkillsKey = 'workbench.personal-skills.v1'
export function personalSkills(): Skill[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(personalSkillsKey) ?? '[]')
    return Array.isArray(list)
      ? list.filter(
          (s) =>
            s?.group === '我的' &&
            !s.capture &&
            [s.id, s.title, s.summary, s.instructions].every((v) => typeof v === 'string')
        )
      : []
  } catch {
    return []
  }
}
