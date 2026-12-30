import { promises as fs } from 'node:fs'
import { extname } from 'node:path'
import type { AgentReference } from '@core/agent'

type ImageMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
const MIME: Record<string, ImageMime> = { '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp' }
/** A smaller copy of a picture for the model to look at, or nothing when the file is best sent as it is. */
export type Shrink = (path: string) => Promise<{ data: Buffer; mime: 'image/png' | 'image/jpeg' } | undefined>

// The name is only how the text mentions the file. What it is, its path says.
const mime = (ref: AgentReference) => MIME[extname(ref.path).toLowerCase()]
export function imageReferences(references: AgentReference[]) { return references.filter(ref => ref.kind === 'file' && mime(ref)) }

/** Each message carries every picture of the conversation again, so a large file is paid for many times over. */
async function light(refs: AgentReference[], shrink?: Shrink) {
  const pictures: { ref: AgentReference; small?: Awaited<ReturnType<Shrink>> }[] = []
  // One after another: decoding holds up the main process.
  for (const ref of imageReferences(refs)) pictures.push({ ref, small: await shrink?.(ref.path).catch(() => undefined) })
  return pictures
}

type CodexInput = { type: 'text'; text: string; text_elements: [] } | { type: 'image'; url: string } | { type: 'localImage'; path: string }
export async function codexInput(prompt: string, references: AgentReference[], shrink?: Shrink): Promise<CodexInput[]> {
  const text = (text: string): CodexInput => ({ type:'text', text, text_elements:[] })
  return [text(prompt), ...(await light(references, shrink)).flatMap(({ ref, small }): CodexInput[] => small
    // Codex tells the model the path of a file it reads by itself. A copy has none, so the original's is written here.
    ? [text('图片 ' + ref.path), { type:'image', url:`data:${small.mime};base64,${small.data.toString('base64')}` }]
    : [{ type:'localImage', path:ref.path }])]
}
export async function claudeInput(prompt: string, references: AgentReference[], shrink?: Shrink) {
  const images = await Promise.all((await light(references, shrink)).map(async ({ ref, small }) => ({ type:'image' as const, source:{ type:'base64' as const,
    media_type:small?.mime ?? mime(ref), data:(small?.data ?? await fs.readFile(ref.path)).toString('base64') } })))
  return [{ type:'text' as const, text:prompt }, ...images]
}
