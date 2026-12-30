import { z } from 'zod'
import { descriptions, MEDIA_INSTRUCTIONS, schemas, type MediaToolBridge } from '../media/contracts'

export interface HostedTools {
  instructions: string
  /** They are about something that a browser can show. */
  browser?: true
  tools: Record<string, { description: string; schema: z.ZodObject; call(args: unknown): Promise<{ success: boolean; text: string; image?: string; images?: string[] }> }>
}
/** Offer these through the channel both agents already use for the application's own tools. */
export function hostedTools({ instructions, tools }: HostedTools): MediaToolBridge {
  return {
    instructions,
    tools: Object.entries(tools).map(([name, { description, schema }]) => ({ name, description, shape: schema.shape as z.ZodRawShape })),
    specs: Object.entries(tools).map(([name, { description, schema }]) => ({ type: 'function', name, description, inputSchema: z.toJSONSchema(schema) as Record<string, unknown> })),
    call: async (name, args) => {
      try { return Object.hasOwn(tools, name) ? await tools[name].call(args) : { success: false, text: '没有这个工具' } }
      catch (error) { return { success: false, text: error instanceof Error ? error.message : String(error) } }
    },
  }
}
/** Adds tools to the ones for creative work. Their own instructions follow the ones that are there. */
export function withTools(media: MediaToolBridge | undefined, tools: HostedTools['tools'], instructions = ''): MediaToolBridge | undefined {
  if (!Object.keys(tools).length) return media
  const more = hostedTools({ instructions, tools })
  if (!media) return more
  return {
    ...media,
    ...(instructions && { instructions: (media.instructions ?? MEDIA_INSTRUCTIONS) + '\n\n' + instructions }),
    tools: [...(media.tools ?? Object.entries(schemas).map(([name, schema]) => ({ name, description: descriptions[name as keyof typeof descriptions], shape: schema.shape as z.ZodRawShape }))), ...more.tools!],
    specs: [...media.specs, ...more.specs],
    call: (name, args) => Object.hasOwn(tools, name) ? more.call(name, args) : media.call(name, args),
  }
}
