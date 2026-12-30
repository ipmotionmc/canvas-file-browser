import { createReadStream } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, relative, sep } from 'node:path'
import { pictureSize, type ContextItem, type ContextLists, type ContextPart, type ContextUse } from '@core/usage'

/** Where a file is, short enough to read: within the project, or from the home folder. */
export function folderOf(path: string, cwd: string) {
  const inside = relative(cwd, path), home = relative(homedir(), path)
  const short = !inside.startsWith('..') && !isAbsolute(inside) ? inside : !home.startsWith('..') && !isAbsolute(home) ? '~' + sep + home : path
  return dirname(short) === '.' ? undefined : dirname(short)
}

interface Piece { part: ContextPart; tokens: number; list?: keyof ContextLists; name?: string; from?: string }
/** About what a text takes. Chinese has far fewer letters to a token. What a call measured corrects it. */
export function guessTokens(text: string) {
  let wide = 0
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x2e7f) wide++
  return wide * .75 + (text.length - wide) / 4
}
const words = (value: unknown): number => typeof value === 'string' ? guessTokens(value)
  : Array.isArray(value) ? value.reduce((n: number, c) => n + (c?.type === 'input_image' ? pictureSize : typeof c?.text === 'string' ? guessTokens(c.text) : 0), 0) : 0

/** What one entry of the model's input is, by the marks Codex puts on its own texts. */
export function codexPieces(item: any, cwd: string): Piece[] {
  if (item?.type === 'additional_tools') return (item.tools ?? []).flatMap((space: any) => {
    const mcp = /^mcp__/.test(space.name ?? ''), tools = Array.isArray(space.tools) ? space.tools : [space]
    return tools.map((tool: any): Piece => ({ part: mcp ? 'mcp' : 'tools', list: mcp ? 'mcp' : 'tools', name: String(tool.name ?? space.name), ...(mcp && { from: String(space.name).slice(5).replaceAll('_', ' ') }), tokens: guessTokens(JSON.stringify(tool)) }))
  })
  if (item?.type === 'message') {
    if (item.role === 'assistant') return [{ part: 'talk', tokens: words(item.content) }]
    return (item.content ?? []).flatMap((c: any): Piece[] => {
      const text = typeof c?.text === 'string' ? c.text.trimStart() : '', tokens = words([c])
      const guide = /^# AGENTS\.md instructions(?: for (.+))?/.exec(text)
      if (item.role === 'user' && guide) { const from = guide[1] && folderOf(guide[1].trim() + sep + 'AGENTS.md', cwd); return [{ part: 'memory', list: 'memory', name: 'AGENTS.md', ...(from && { from }), tokens }] }
      if (item.role === 'user' && !text.startsWith('<environment_context>')) return [{ part: 'talk', tokens }]
      if (text.startsWith('<skills_instructions>')) {
        const skills = [...text.matchAll(/^- (.+?): .*\(file: .+\)$/gm)].map((m): Piece => ({ part: 'skills', list: 'skills', name: m[1], tokens: guessTokens(m[0]) }))
        return [...skills, { part: 'skills', tokens: Math.max(0, tokens - skills.reduce((n, s) => n + s.tokens, 0)) }]
      }
      return [{ part: text.startsWith('<tools>') ? 'tools' : 'prompt', tokens }]
    })
  }
  if (/_call$/.test(item?.type ?? '')) return [{ part: 'results', tokens: words(item.input ?? item.arguments ?? JSON.stringify(item.action ?? '')) }]
  if (/_call_output$/.test(item?.type ?? '')) return [{ part: 'results', tokens: words(item.output) }]
  // Kept encrypted. Its size still tells about how much it is.
  if (item?.type === 'reasoning' || item?.type === 'compaction') return [{ part: 'talk', tokens: Math.max(0, String(item.encrypted_content ?? '').length * .75 - 650) / 4 }]
  return []
}

const sum = (pieces: Piece[]) => pieces.reduce((n, p) => n + p.tokens, 0)
const said = (p: Piece) => p.part === 'talk' || p.part === 'results'

/**
 * Codex tells how full the context is, but not of what. The record it keeps of a conversation on this computer has
 * everything the model was given, in order, with the tokens each call measured. From both follows about what each part
 * takes. The record is only read, and only what was added since the last time.
 */
export class CodexRecord {
  used = 0
  window = 0
  private pieces: Piece[] = []
  private measured = 0
  private held = 0
  private total = -1
  /** How the first call corrected the guesses. The same texts come back after a compaction. */
  private first = 0
  private summed = false
  private at = 0
  private rest: Buffer[] = []
  private reading?: Promise<void>
  constructor(private path: string, private cwd: string) {}
  read() { return this.reading ??= this.more().finally(() => { this.reading = undefined }) }
  private async more() {
    for await (const chunk of createReadStream(this.path, { start: this.at }) as AsyncIterable<Buffer>) {
      this.at += chunk.length
      let from = 0
      for (let end; (end = chunk.indexOf(10, from)) >= 0; from = end + 1) {
        this.rest.push(chunk.subarray(from, end))
        this.line(this.rest.length > 1 ? Buffer.concat(this.rest) : this.rest[0])
        this.rest = []
      }
      if (from < chunk.length) this.rest.push(chunk.subarray(from))
    }
  }
  private line(line: Buffer) {
    // Most of a record is a second copy of the results, for display.
    const start = line.toString('latin1', 0, 160), event = start.includes('"event_msg"')
    if (event ? !start.includes('"token_count"') : !start.includes('"response_item"') && !start.includes('"compacted"')) return
    let entry: any
    try { entry = JSON.parse(line.toString('utf8')) } catch { return }
    const p = entry.payload
    if (entry.type === 'response_item') this.pieces.push(...codexPieces(p, this.cwd))
    else if (entry.type === 'compacted' && Array.isArray(p?.replacement_history)) {
      this.pieces = p.replacement_history.flatMap((item: any) => codexPieces(item, this.cwd))
      if (this.first) for (const piece of this.pieces) if (!said(piece)) piece.tokens *= this.first
      this.measured = this.held = 0; this.summed = !!this.first
    } else if (p?.type === 'token_count' && p.info?.last_token_usage) this.count(p.info)
  }
  /** What was added since the last call took what this one holds more. */
  private count({ last_token_usage: last, total_token_usage: total, model_context_window: window }: any) {
    if (window > 0) this.window = window
    // Right after a compaction there is a new figure without a new call: Codex's own guess, until the next call.
    const guess = total?.total_tokens === this.total
    if (!(last.total_tokens > 0) || (guess && last.total_tokens === this.used)) return
    this.total = total?.total_tokens
    this.used = last.total_tokens
    if (guess && !this.summed) return
    let added = this.pieces.slice(this.measured), grown = Math.max(0, this.used - this.held)
    // The summary is encrypted, so it is the one text whose size nobody knows. It took what the others leave.
    if (this.summed) { grown -= sum(added.filter(p => !said(p))); added = added.filter(said) }
    const guessed = sum(added), f = grown / guessed
    // Pictures are guessed far too high at times. Far more than guessed means that something else came in.
    if (guessed && f >= 0 && (f < 5 || this.summed)) { for (const piece of added) piece.tokens *= f; this.first ||= f }
    if (guess) return
    this.summed = false
    this.measured = this.pieces.length; this.held = this.used
  }
  /** Nothing when the record does not add up, as with one of a later version. */
  detail(used = this.used): Pick<ContextUse, 'parts' | 'lists' | 'estimated'> | undefined {
    const all = sum(this.pieces), f = used / all
    if (!all || !used || f < .5 || f > 2) return
    const parts: NonNullable<ContextUse['parts']> = {}, lists: ContextLists = {}, named = new Map<string, ContextItem>()
    for (const { part, tokens, list, name, from } of this.pieces) {
      parts[part] = (parts[part] ?? 0) + tokens * f
      if (!list || !name) continue
      // Tools and skills are told again when they change.
      const key = JSON.stringify([list, name, from]), known = named.get(key)
      if (known) { known.tokens += tokens * f; continue }
      const item = { name, ...(from && { from }), tokens: tokens * f }
      named.set(key, item); (lists[list] ??= []).push(item)
    }
    for (const id of Object.keys(parts) as ContextPart[]) parts[id] = Math.round(parts[id]!)
    for (const items of Object.values(lists)) { items.sort((a, b) => b.tokens - a.tokens); for (const item of items) item.tokens = Math.round(item.tokens) }
    return { parts, lists, estimated: true }
  }
}
