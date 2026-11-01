/** Public media task state. No provider credentials, task IDs or remote URLs. */
export type MediaState = 'preparing' | 'submitted' | 'running' | 'succeeded' | 'failed' | 'interrupted'
export interface MediaJobView {
  jobId: string; kind: 'image' | 'video'; state: MediaState; phase: string
  outputPath: string; references: string[]; createdAt: number; updatedAt: number; error?: string
}
export function parseMediaJob(text:string):MediaJobView | null {
  try {
    const value=JSON.parse(text) as Partial<MediaJobView>
    if (typeof value.jobId!=='string' || !['image','video'].includes(value.kind ?? '') || !['preparing','submitted','running','succeeded','failed','interrupted'].includes(value.state ?? '') || typeof value.phase!=='string' || typeof value.outputPath!=='string' || !Array.isArray(value.references) || !value.references.every(r=>typeof r==='string') || typeof value.createdAt!=='number' || typeof value.updatedAt!=='number' || (value.error!==undefined && typeof value.error!=='string')) return null
    return value as MediaJobView
  } catch {return null}
}
