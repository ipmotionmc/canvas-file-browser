import { promises as fs } from 'node:fs'
import { extname } from 'node:path'
import type { AgentReference } from '@core/agent'
const MIME: Record<string, 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'> = { '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp' }
export function imageReferences(references: AgentReference[]) { return references.filter(ref => ref.kind === 'file' && MIME[extname(ref.name).toLowerCase()]) }
export function codexInput(prompt: string, references: AgentReference[]) {
  return [{ type:'text', text:prompt, text_elements:[] }, ...imageReferences(references).map(ref => ({ type:'localImage', path:ref.path }))]
}
export async function claudeInput(prompt: string, references: AgentReference[]) {
  const images = await Promise.all(imageReferences(references).map(async ref => ({ type:'image' as const, source:{ type:'base64' as const, media_type:MIME[extname(ref.name).toLowerCase()], data:(await fs.readFile(ref.path)).toString('base64') } })))
  return [{ type:'text' as const, text:prompt }, ...images]
}
