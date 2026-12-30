import { promises as fs } from 'node:fs'
import { isAbsolute, join, normalize } from 'node:path'
import { z } from 'zod'

const marker = z.object({ version: z.literal(1), plugin: z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/), kind: z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/), file: z.string().min(1).max(500) })
export interface ProjectMark { plugin: string; kind: string; file: string }
export const markFile = (dir: string) => join(dir, '.bohu', 'project.json')

/** What a folder says about itself: which plugin shows it, and its main file. Anything that is not right counts as an ordinary folder. */
export async function mark(dir: string): Promise<ProjectMark | undefined> {
  const text = await fs.readFile(markFile(dir), 'utf8').catch(() => '')
  if (!text) return
  try {
    const { plugin, kind, file } = marker.parse(JSON.parse(text)), path = normalize(file)
    // The file may not be there yet, but it is never somewhere else.
    if (isAbsolute(file) || /^\.\.(?:[/\\]|$)/.test(path) || path === '.' || /[\\\0]/.test(file)) return
    return { plugin, kind, file: path }
  } catch { return }
}
