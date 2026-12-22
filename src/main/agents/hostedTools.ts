import { z } from 'zod'
import type { MediaToolBridge } from '../media/contracts'

export interface HostedTools {
  instructions: string
  tools: Record<string, { description: string; schema: z.ZodObject; call(args: unknown): Promise<{ success: boolean; text: string }> }>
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
