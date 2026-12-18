import { nodePath, type ReplayState } from '@core/operations'
import type { Entry } from '@core/types'
import { jobActive } from '@core/media'

/** Read-only canvas projection of jobs already observed at the playhead.
 * No editable seed, provider handle, new file version or synthetic OP is created. */
export function replaySeeds(state: ReplayState) {
  const pending = new Map<string, Entry[]>()
  const jobs = Object.values(state.generations ?? {}).filter(jobActive)
  if (!jobs.length) return pending
  const paths = new Map(
    Object.values(state.nodes)
      .filter((n) => !n.deleted)
      .map((n) => [n.id === state.rootId ? '' : nodePath(state, n.id), n])
  )
  const used = new Set<string>()
  for (const job of jobs) {
    if (paths.has(job.outputPath) || used.has(job.outputPath)) continue
    const slash = job.outputPath.lastIndexOf('/')
    const parent = paths.get(slash < 0 ? '' : job.outputPath.slice(0, slash))
    if (parent?.kind !== 'directory') continue
    const name = job.outputPath.slice(slash + 1).replace(/\.[^.]+$/, '') + '.seed.json'
    if (paths.has(job.outputPath.slice(0, slash + 1) + name)) continue
    used.add(job.outputPath)
    const id = '@job/' + job.jobId
    const list = pending.get(parent.id) ?? []
    const recipe = job.recipe
    list.push({
      id,
      path: id,
      name,
      kind: 'file',
      fileType: 'doc',
      size: 0,
      mtime: 0,
      seed: {
        kind: job.kind,
        state: job.state,
        phase: job.phase,
        aspectRatio: recipe?.ratio,
        promptPreview: recipe?.prompt.slice(0, 160),
        referenceCount: recipe?.references.length,
        spec: [recipe?.ratio, recipe?.size, recipe?.seconds && recipe.seconds + 's']
          .filter(Boolean)
          .join(' · '),
      },
    })
    pending.set(parent.id, list)
  }
  return pending
}
