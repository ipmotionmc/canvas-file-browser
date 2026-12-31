import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AgentRequest, ProjectChange } from '@core/agent'
import type { ProjectTool } from '@core/plugins'
import type { HostedTools } from '../agents/hostedTools'

/** What a turn hands to the tools of the project it works in. */
export interface ProjectScope {
  signal: AbortSignal
  /** A step in the conversation. */
  step(id: string, title: string, text: string, state: 'running' | 'completed' | 'failed', images?: string[]): void
  ask(request: Omit<AgentRequest, 'id'>): Promise<{ approved: boolean }>
  /** Something is different now, and can be taken back. */
  changed(change: ProjectChange): void
}
/** A project shown by a plugin, as a conversation in it needs to know it. */
export interface ProjectAgent {
  plugin: string
  /** Written by the program of the plugin all the time, so it is no file an agent made. */
  own(path: string): boolean
  instructions: string
  tools(scope: ProjectScope): HostedTools['tools']
}
const answer = z.object({
  value: z.unknown().optional(),
  note: z.string().max(200).optional(),
  change: z.object({ id: z.string().min(1).max(200), text: z.string().min(1).max(100), tab: z.string().min(1).max(200).optional() }).optional(),
  /** JPEG, as Base64. The agent sees them, and so does the user. */
  images: z.string().max(2_100_000).regex(/^\/9j\//, '需要 JPEG').array().max(8).optional(),
  confirm: z.object({ token: z.string().min(1).max(400), title: z.string().min(1).max(100), detail: z.string().max(4000).default(''), action: z.string().min(1).max(20).optional() }).optional(),
})
export type ProjectAnswer = z.infer<typeof answer>
export const readAnswer = (raw: unknown): ProjectAnswer => {
  const read = answer.safeParse(raw)
  if (!read.success) throw Error('插件的回答无效：' + read.error.issues[0].path.join('.') + ' ' + read.error.issues[0].message)
  return read.data
}
export const LONGEST = 60_000
/** It is in every turn, so nobody gets to write a book. */
export const GUIDE = 8000
/** Names the plugin, since several could have a tool with the same name. */
export const toolName = (plugin: string, name: string) => plugin.replaceAll('-', '_') + '_' + name

/** The tools of one plugin for one turn. `post` reaches its program, which knows the project by itself. */
export function projectTools(plugin: string, list: ProjectTool[], post: (name: string, body: unknown, signal: AbortSignal) => Promise<unknown>, { signal, step, ask, changed }: ProjectScope): HostedTools['tools'] {
  return Object.fromEntries(list.map(({ name, title, description, input }) => {
    const schema = z.fromJSONSchema(input as Parameters<typeof z.fromJSONSchema>[0]) as z.ZodObject
    return [toolName(plugin, name), { description, schema, call: async (args: unknown) => {
      const id = 'project-' + randomUUID(), line = (note?: string) => note ? title + ' · ' + note : title
      const end = (success: boolean, text: string, note?: string, images?: string[]) => { step(id, line(note), text, success ? 'completed' : 'failed', images); return { success, text, ...(images?.length && { images }) } }
      step(id, title, '', 'running')
      try {
        const given = schema.safeParse(args)
        if (!given.success) return end(false, '参数无效：' + given.error.issues.slice(0, 3).map((i) => i.path.join('.') + ' ' + i.message).join('；'))
        let confirmed: string | undefined
        // What somebody agreed to may have changed meanwhile. Then it is another question.
        for (let n = 0; n < 4; n++) {
          const result = readAnswer(await post(name, { input: given.data, ...(confirmed && { confirmed }) }, signal))
          if (!result.confirm) {
            if (result.change) changed(result.change)
            const text = JSON.stringify(result.value ?? null)
            return end(true, text.length > LONGEST ? text.slice(0, LONGEST) + '\n……内容太长，后面的省略了，请缩小范围' : text, result.note, result.images)
          }
          const { token, title: question, detail, action } = result.confirm
          if (!(await ask({ kind: 'approval', title: question, detail, action, autoEligible: true })).approved) return end(false, '用户没有同意，什么也没有改', '没有同意')
          confirmed = token
        }
        return end(false, '内容一直在变，没有完成')
      } catch (error) { return end(false, signal.aborted ? '任务已停止' : error instanceof Error ? error.message : String(error)) }
    } }]
  }))
}
