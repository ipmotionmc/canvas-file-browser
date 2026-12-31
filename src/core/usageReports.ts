import { mediaModels } from './mediaModels'

/**
 * Everything the client may count, and what is said about it. The website's backend takes nothing else
 * (services/site/reports.go), so the two lists change together.
 */
export interface UsageEvents {
  /** Opened, or used again on another day while it stayed open. */
  app_open: {}
  sign_in: {}
  chat_start: { agent: 'codex' | 'claude'; model: string }
  generation_start: { kind: 'image' | 'video' | 'audio'; model: string }
  generation_end: { kind: 'image' | 'video' | 'audio'; model: string; result: 'ok' | 'failed' }
  update_done: { from: string }
  error: { area: 'agent' | 'generation' | 'update' | 'crash' | 'window'; kind?: 'codex' | 'claude' | 'image' | 'video' | 'audio' | 'page' | 'process' }
}
export type UsageEvent = keyof UsageEvents

/** Whether counting is on, and whether the person was told about it. Nothing is sent before that. */
export interface UsageReportsState { available: boolean; on: boolean; told: boolean }

const media = new Set(mediaModels.map(model => model.id))
/** A model someone set up under a name of their own is only "other": the name may say who they are. */
export const mediaModelName = (id?: string) => id && media.has(id) ? id : 'other'
export function agentModelName(id?: string) {
  const name = id?.toLowerCase().replace(/^codex\//, '').replace(/\[[^\]]*\]$/, '') ?? ''
  return /^(gpt-\d[a-z0-9.-]{0,30}|claude-(opus|sonnet|haiku|fable)-[0-9-]{1,20}|opus|sonnet|haiku|fable)$/.test(name) ? name : 'other'
}
