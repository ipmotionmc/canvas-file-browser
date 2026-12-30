import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readSkillDocument } from '../src/core/skillDocument.ts'
import { byOrder, officialSkill } from '../src/core/skills.ts'

const folder = join(import.meta.dirname, '../skills')
/** The skills that come with the application, as it reads them. */
export const officialSkills = readdirSync(folder).map((id) => officialSkill(readSkillDocument(readFileSync(join(folder, id, 'SKILL.md'), 'utf8'), id))).sort(byOrder)
