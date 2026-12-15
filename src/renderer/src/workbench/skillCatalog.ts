/// <reference types="vite/client" />
import storyboard from '../../../../docs/skills/storyboard-production/SKILL.md?raw'
import memory from '../../../../docs/skills/creative-memory/SKILL.md?raw'
import review from '../../../../docs/skills/film-review/SKILL.md?raw'
import revise from '../../../../docs/skills/revise-shot/SKILL.md?raw'
import { readSkillDocument } from '@core/skillDocument'
import { builtins, type Skill } from '@core/skills'

// Desktop availability is declared by the app, never by imported frontmatter.
function creativeSkill(source: string, id: string, output: string): Skill {
  return { ...readSkillDocument(source, id), group: '创作', output, attach: true }
}

export const applicationSkills = [
  ...builtins,
  creativeSkill(storyboard, 'production', '视频'),
  creativeSkill(memory, 'creative-memory', 'Markdown'),
  creativeSkill(review, 'film-review', '对话'),
  creativeSkill(revise, 'revise-shot', '视频'),
]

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
