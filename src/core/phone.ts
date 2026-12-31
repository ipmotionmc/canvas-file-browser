import type { AgentEvent, AgentMessage, AgentSession, ApprovalMode } from './agent'

/** A whole conversation and the number of its state, which the next changes build on. */
export interface PhoneSession { session: AgentSession; rev: number; approvalMode?: ApprovalMode }
/** The session without its messages, and for the one being read what changed in them: everything from `from` on. */
export type PhoneSessionEvent = AgentEvent & { patch?: { base: number; rev: number; from: number; messages: AgentMessage[] } }

/** A phone or tablet that was allowed in. Its secret never leaves the main process and the phone itself. */
export interface PhoneDevice { id: string; name: string; /** The computer's address it was let in at. Browsers keep a pass for that address only. */ address: string; addedAt: number; seenAt: number; online: boolean }
/** Someone scanned the code. Both screens show the same number, so the right phone is let in. */
export interface PhoneRequest { id: string; name: string; number: string; address: string }
/** What the page of a colleague knows of a plugin. */
export interface SharedPlugin { key: string; name: string; color?: string }
/** A colleague, let in to these plugins and nothing else. */
export interface PhoneGuest { id: string; name: string; plugins: string[]; addedAt: number; seenAt: number; online: boolean }
export interface GuestRequest { id: string; name: string; plugin: string; number: string; address: string }
export interface PhoneStatus {
  /** For the user's own phones. */
  on: boolean
  /** What colleagues know the user as. */
  owner: string
  /** Plugins that are shared right now, and the link for each while there is a network. */
  shares: { plugin: string; link?: string }[]
  guests: PhoneGuest[]
  joins: GuestRequest[]
  /** Where the phone goes, without the pairing code. Several when the computer is on several networks. */
  addresses: string[]
  address?: string
  /** The address with a pairing code that works once, for a few minutes. */
  link?: string
  devices: PhoneDevice[]
  requests: PhoneRequest[]
  error?: string
}

/** What a phone may ask for: the open project's canvas, files, tables, generations and conversations.
 * Everything else stays on the computer: accounts, keys, installed tools, plugins' switches, updates, the browser
 * and settings that hold for every conversation. A new channel is closed to phones until it is named here. */
export const phoneChannels: ReadonlySet<string> = new Set([
  'fs:root', 'fs:setRoot', 'fs:resolve', 'fs:complete', 'fs:move', 'fs:mkdir', 'fs:rename', 'fs:rmdirEmpty', 'fs:createFile', 'fs:saveImages',
  'fs:currentTask', 'fs:search', 'fs:list', 'fs:listUpdates', 'fs:watch', 'fs:thumb', 'clip:files', 'clip:state', 'clip:paste',
  'layout:read', 'layout:save', 'canvas:undo', 'csv:read', 'csv:edit', 'csv:schema', 'csv:attachments',
  'seeds:jobs', 'seeds:save', 'seeds:update', 'seeds:renew', 'seeds:history', 'seeds:attach', 'seeds:snapshot', 'seeds:capabilities', 'seeds:submit', 'seeds:resume', 'seeds:transcribe',
  'agent:snapshot', 'agent:detect', 'agent:create', 'agent:models', 'agent:setModel', 'agent:setEffort', 'agent:rename', 'agent:send', 'agent:followUp',
  'agent:stop', 'agent:stopSequence', 'agent:approvalMode', 'agent:answer', 'agent:compact', 'agent:undoProject', 'agent:context', 'agent:referenceFiles', 'agent:pasteImages',
  'plugins:list', 'plugins:look', 'plugins:open', 'plugins:close', 'plugins:call', 'plugins:resolve', 'plugins:picture', 'plugins:keepPicture', 'plugins:plain', 'plugins:create',
  'plugins:openApp', 'plugins:use', 'plugins:inside', 'plugins:dialog', 'plugins:projectKinds', 'plugins:openProject', 'plugins:status', 'plugins:activity', 'plugins:report',
  'skills:list', 'skills:allow', 'skills:save', 'skills:remove', 'skills:copy', 'skills:adopt',
  'projects:list', 'usage:read', 'runtime:status',
])
/** All a colleague may ask for, and only about the plugins they were let in to. A new channel is closed to them until it is named here. */
export const guestChannels: ReadonlySet<string> = new Set(['plugins:shared', 'plugins:openApp', 'plugins:close', 'plugins:call', 'plugins:use', 'plugins:inside', 'plugins:dialog', 'plugins:look', 'plugins:report'])
/** Events a phone hears. The rest is about windows, accounts and tools of the computer. */
export const phoneEvents: ReadonlySet<string> = new Set([
  'fs:changed', 'canvas:activity', 'fs:taskProgress', 'agent:event', 'media:configured', 'plugins:changed', 'plugins:event', 'plugins:status', 'plugins:activity', 'skills:changed', 'usage:changed', 'project:changed', 'projects:changed', 'host:reload', 'host:hello',
])

/** "iPhone", "Pixel 8": enough to recognize the phone in one's hand. */
export function deviceName(agent: string) {
  if (/iPhone/.test(agent)) return 'iPhone'
  if (/iPad/.test(agent)) return 'iPad'
  const model = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/.exec(agent)?.[1]?.trim()
  if (model) return model === 'K' ? 'Android' : model.slice(0, 40)
  if (/Android/.test(agent)) return 'Android'
  return /Windows/.test(agent) ? 'Windows' : /Macintosh/.test(agent) ? 'Mac' : '手机'
}

/** Only home and office networks: never an address that could be reached from the internet. */
export function privateAddress(address: string) {
  const [a, b] = address.replace(/^::ffff:/, '').split('.').map(Number)
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
}
