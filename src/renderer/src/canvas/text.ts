import { entryRevision, type Entry, type FileSource } from '@core/types'
import { csvColumns, csvDelimiter, csvValues, isCsv, parseCsv, type CsvColumn, type CsvData, type CsvSchema } from '@core/csvTable'
import { drawCsvPreview } from './csvPreview'
import { decodeText } from '@core/textEncoding'
export { decodeText } from '@core/textEncoding'

// 代码 / 文本文件在画布上的内容：解码、轻量着色、符号提取、缩略色条。
// 着色和符号都是按行的正则级别实现，目标是"远看认得出、近看读得顺"，不追求编译器级准确。

const PEEK_BYTES = 512 * 1024      // 画布上只读文件开头这么多
const MAX_LINES = 20000
const CAP = 300                    // 缓存的文件数
const CONCURRENCY = 4
const STALE_FRAMES = 45

// ---------- 语言族 ----------

export type Fam = 'c' | 'hash' | 'sql' | 'md' | 'html' | 'plain'

const FAM: Record<string, Fam> = {}
for (const e of ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'vue', 'svelte', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cc', 'cpp',
  'hpp', 'cxx', 'm', 'mm', 'cs', 'go', 'rs', 'dart', 'scala', 'php', 'css', 'scss', 'less', 'json', 'jsonc', 'proto', 'graphql', 'zig']) FAM[e] = 'c'
for (const e of ['py', 'rb', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'r', 'jl',
  'ex', 'exs', 'nim', 'gitignore', 'dockerfile', 'makefile']) FAM[e] = 'hash'
for (const e of ['sql', 'lua']) FAM[e] = 'sql'
for (const e of ['md', 'markdown']) FAM[e] = 'md'
for (const e of ['html', 'htm', 'xml']) FAM[e] = 'html'

export function extOf(name: string) {
  const lower = name.toLowerCase()
  if (lower === 'dockerfile' || lower === 'makefile') return lower
  const i = lower.lastIndexOf('.')
  return i >= 0 ? lower.slice(i + 1) : ''
}
export const famOf = (name: string): Fam => FAM[extOf(name)] ?? 'plain'

// ---------- 着色 ----------

/** 颜色类别 */
export const C = { Text: 0, Comment: 1, String: 2, Number: 3, Keyword: 4, Type: 5, Func: 6, Heading: 7, Tag: 8 } as const
export const COLORS = ['#abb2bf', '#7f848e', '#98c379', '#d19a66', '#c678dd', '#e5c07b', '#61afef', '#e06c75', '#e06c75']

export type Tok = [start: number, end: number, cls: number]

const KW = new Set(`abstract and as async await break case catch class const continue def default defer del do elif else enum export extends
false final finally fn for from func function go if impl implements import in instanceof interface is let loop match mod module mut new nil
None not null or override package pass private protected pub public raise readonly return self Self static struct super switch this throw
throws trait true True False try type typeof undefined unless until use val var void when where while with yield begin end then fi esac
local elseif select insert update delete create table where join on group by order limit values into set alter drop index view and or
lambda assert global nonlocal chan range map interface println echo exit`.split(/\s+/))

/** 块状态：0 无；1 在 /* *\/ 里；2 在 <!-- --> 里；3 在 """ 里；4 在 ''' 里；5 在 ` 模板串里；6 在 markdown 代码块里 */
export function tokenize(line: string, fam: Fam, state: number): { toks: Tok[]; state: number } {
  const toks: Tok[] = []
  const n = line.length
  let i = 0
  const closeBlock = (close: string, cls: number, next: number) => {
    const j = line.indexOf(close, i)
    if (j < 0) { toks.push([i, n, cls]); i = n; return next }
    toks.push([i, j + close.length, cls]); i = j + close.length; return 0
  }
  if (fam === 'md') {
    if (/^\s*```/.test(line)) return { toks: [[0, n, C.String]], state: state === 6 ? 0 : 6 }
    if (state === 6) return { toks: [[0, n, C.String]], state }
    const h = /^#{1,6}\s/.exec(line)
    if (h) return { toks: [[0, n, C.Heading]], state: 0 }
    const re = /`[^`]*`|\*\*[^*]+\*\*|\[[^\]]*\]\([^)]*\)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(line))) toks.push([m.index, m.index + m[0].length, m[0][0] === '`' ? C.String : m[0][0] === '[' ? C.Func : C.Type])
    return { toks, state: 0 }
  }
  if (fam === 'plain') return { toks, state: 0 }

  while (i < n) {
    if (state === 1) { state = closeBlock('*/', C.Comment, 1); continue }
    if (state === 2) { state = closeBlock('-->', C.Comment, 2); continue }
    if (state === 3) { state = closeBlock('"""', C.String, 3); continue }
    if (state === 4) { state = closeBlock("'''", C.String, 4); continue }
    if (state === 5) { state = closeBlock('`', C.String, 5); continue }
    const ch = line[i], two = line.substr(i, 2)
    // 注释
    if ((fam === 'c' && two === '//') || (fam === 'hash' && ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) || (fam === 'sql' && two === '--')) {
      toks.push([i, n, C.Comment]); break
    }
    if (fam === 'c' && two === '/*') { i += 2; toks.push([i - 2, i, C.Comment]); state = 1; continue }
    if (fam === 'html' && line.startsWith('<!--', i)) { state = 2; continue }
    // 字符串
    if (fam === 'hash' && (line.startsWith('"""', i) || line.startsWith("'''", i))) {
      const q = line.substr(i, 3); const j = line.indexOf(q, i + 3)
      if (j < 0) { toks.push([i, n, C.String]); return { toks, state: q === '"""' ? 3 : 4 } }
      toks.push([i, j + 3, C.String]); i = j + 3; continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1
      while (j < n && line[j] !== ch) j += line[j] === '\\' ? 2 : 1
      if (j >= n && ch === '`' && fam === 'c') { toks.push([i, n, C.String]); return { toks, state: 5 } }
      toks.push([i, Math.min(n, j + 1), C.String]); i = j + 1; continue
    }
    // 数字
    if (/[0-9]/.test(ch) && (i === 0 || !/[\w$]/.test(line[i - 1]))) {
      let j = i + 1
      while (j < n && /[\w.]/.test(line[j])) j++
      toks.push([i, j, C.Number]); i = j; continue
    }
    // 标识符
    if (/[A-Za-z_$@]/.test(ch)) {
      let j = i + 1
      while (j < n && /[\w$-]/.test(line[j]) && !(line[j] === '-' && fam !== 'html' && fam !== 'hash')) j++
      const word = line.slice(i, j)
      if (fam === 'html' && line[i - 1] === '<' || fam === 'html' && line.substr(i - 2, 2) === '</') toks.push([i, j, C.Tag])
      else if (KW.has(word)) toks.push([i, j, C.Keyword])
      else {
        let k = j; while (k < n && line[k] === ' ') k++
        if (line[k] === '(') toks.push([i, j, C.Func])
        else if (/[A-Z]/.test(ch) && word.length > 1) toks.push([i, j, C.Type])
        else if (fam === 'hash' && line[k] === ':' && /^\s*$/.test(line.slice(0, i))) toks.push([i, j, C.Func])   // yaml 键
        else if (fam === 'c' && line[k] === ':' && line[i - 1] === '"') toks.push([i, j, C.Func])
      }
      i = j; continue
    }
    i++
  }
  return { toks, state }
}

// ---------- 符号 ----------

export interface Sym { name: string; line: number; kind: 'class' | 'fn' | 'type' | 'head'; member: boolean }

type Rule = [RegExp, Sym['kind'], number /* 名字所在分组 */]
const JS: Rule[] = [
  [/^(\s*)(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, 'fn', 2],
  [/^(\s*)(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 'class', 2],
  [/^(\s*)(?:export\s+)?(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/, 'type', 2],
  [/^(\s*)(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/, 'fn', 2],
  [/^(\s+)(?:(?:public|private|protected|static|readonly|async|get|set|override)\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\([^)]*\)\s*(?::\s*[^{=]+)?\{\s*$/, 'fn', 2],
]
const RULES: Record<string, Rule[]> = {
  js: JS, mjs: JS, cjs: JS, jsx: JS, ts: JS, mts: JS, cts: JS, tsx: JS, vue: JS, svelte: JS,
  py: [[/^(\s*)(?:async\s+)?def\s+(\w+)/, 'fn', 2], [/^(\s*)class\s+(\w+)/, 'class', 2]],
  go: [[/^()func\s+(?:\([^)]*\)\s*)?(\w+)/, 'fn', 2], [/^()type\s+(\w+)/, 'type', 2]],
  rs: [
    [/^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+(\w+)/, 'fn', 2],
    [/^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|union)\s+(\w+)/, 'type', 2],
    [/^(\s*)impl(?:<[^>]*>)?\s+(?:[\w:<>]+\s+for\s+)?([\w:]+)/, 'class', 2],
  ],
  rb: [[/^(\s*)(?:def)\s+([\w.?!]+)/, 'fn', 2], [/^(\s*)(?:class|module)\s+([\w:]+)/, 'class', 2]],
  php: [[/^(\s*)(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+(\w+)/, 'fn', 2], [/^(\s*)(?:abstract\s+|final\s+)?(?:class|interface|trait)\s+(\w+)/, 'class', 2]],
  sh: [[/^(\s*)(?:function\s+)?([\w-]+)\s*\(\)\s*\{/, 'fn', 2]],
  md: [[/^()(#{1,3})\s+(.+)/, 'head', 3]],
  yaml: [[/^()([A-Za-z_][\w-]*)\s*:/, 'head', 2]],
  toml: [[/^()\[+([^\]]+)\]+/, 'head', 2]],
  json: [[/^(\s{2}|\t)"([^"]+)"\s*:/, 'head', 2]],
  sql: [[/^(\s*)create\s+(?:or\s+replace\s+)?(?:table|view|function|procedure|index)\s+(?:if\s+not\s+exists\s+)?([\w."]+)/i, 'type', 2]],
  css: [[/^()([.#@]?[\w-][^{,]*?)\s*[{,]\s*$/, 'type', 2]],
}
const OO: Rule[] = [
  [/^(\s*)(?:[\w@]+\s+)*(?:class|interface|struct|enum|object|protocol|extension|record)\s+(\w+)/, 'class', 2],
  [/^(\s*)(?:[\w@]+\s+)*(?:func|fun|def)\s+(\w+)/, 'fn', 2],
  [/^(\s+)(?:(?:public|private|protected|internal|static|final|override|virtual|async|synchronized)\s+)+[\w<>[\],.?\s]*?\s(\w+)\s*\([^;]*$/, 'fn', 2],
]
for (const e of ['java', 'kt', 'kts', 'swift', 'cs', 'dart', 'scala']) RULES[e] = OO
const CFN: Rule[] = [
  [/^()(?:typedef\s+)?(?:struct|class|enum|union|namespace)\s+(\w+)/, 'class', 2],
  [/^()(?!if\b|while\b|for\b|return\b|else\b|switch\b)[A-Za-z_][\w:*&<>\s]*?[\s*&]([A-Za-z_]\w*(?:::\w+)?)\s*\([^;]*$/, 'fn', 2],
]
for (const e of ['c', 'h', 'cc', 'cpp', 'hpp', 'cxx', 'm', 'mm']) RULES[e] = CFN
RULES.yml = RULES.yaml; RULES.markdown = RULES.md; RULES.bash = RULES.zsh = RULES.sh; RULES.jsonc = RULES.json; RULES.scss = RULES.less = RULES.css

export function extractSymbols(lines: string[], name: string): Sym[] {
  const rules = RULES[extOf(name)]
  if (!rules) return []
  const out: Sym[] = []
  const skip = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'constructor', 'else'])
  for (let i = 0; i < lines.length && out.length < 400; i++) {
    const l = lines[i]
    if (l.length > 300) continue
    for (const [re, kind, g] of rules) {
      const m = re.exec(l)
      if (!m) continue
      const nm = m[g]?.trim()
      if (!nm || skip.has(nm)) continue
      const member = kind === 'head' ? (m[2]?.length ?? 1) > 1 && m[2]?.startsWith('#') : (m[1]?.length ?? 0) > 0
      out.push({ name: nm.length > 48 ? nm.slice(0, 47) + '…' : nm, line: i, kind, member })
      break
    }
  }
  return out
}

// ---------- 文档 ----------

/** 缩略色条的排布：长文件分成几栏，像报纸一样 */
export interface Mini { cols: number; rows: number; W: number; H: number; rowH: number; colW: number; cw: number }
const MINI_W = 240, MINI_H = 150, MINI_LINES = 4000

export class TextDoc {
  table: CsvData | null = null
  tableSchema: CsvSchema = { version: 1, columns: [] }
  tableColumns: CsvColumn[] = []
  tableImages = new Map<string, ImageBitmap>()
  tablePaths?: Set<string>
  lines: string[]
  fam: Fam
  symbols: Sym[]
  mini: Mini
  bitmap: ImageBitmap | null = null
  private states: number[] = [0]
  private tokCache = new Map<number, Tok[]>()

  constructor(text: string, public name: string, public truncated: boolean) {
    if (isCsv(name)) { try { this.table = parseCsv(text, csvDelimiter(name)); this.tableColumns = csvColumns(this.table, this.tableSchema) } catch { /* Malformed files retain a raw text preview. */ } }
    const raw = text.split(/\r?\n/)
    if (raw.length > 1 && raw[raw.length - 1] === '') raw.pop()
    this.lines = raw.slice(0, MAX_LINES).map(l => l.replace(/\t/g, '  '))
    if (raw.length > MAX_LINES) this.truncated = true
    this.fam = famOf(name)
    this.symbols = extractSymbols(this.lines, name)
    this.mini = layoutMini(Math.min(this.lines.length, MINI_LINES))
  }

  /** 第 i 行的着色；块状态从头顺推并缓存 */
  tokens(i: number): Tok[] {
    const hit = this.tokCache.get(i)
    if (hit) return hit
    while (this.states.length <= i) {
      const k = this.states.length - 1
      this.states.push(tokenize(this.lines[k] ?? '', this.fam, this.states[k]).state)
    }
    const { toks } = tokenize(this.lines[i] ?? '', this.fam, this.states[i])
    if (this.tokCache.size > 4000) this.tokCache.clear()
    this.tokCache.set(i, toks)
    return toks
  }

  /** 生成缩略色条位图 */
  async renderMini() {
    const { cols, rows, rowH, colW, cw, W, H } = this.mini
    const c = new OffscreenCanvas(W, H), g = c.getContext('2d')!
    if (this.table) { drawCsvPreview(g, this, 0, 0, W, H); this.bitmap = await createImageBitmap(c); return }
    const n = Math.min(this.lines.length, MINI_LINES)
    for (let i = 0; i < n; i++) {
      const line = this.lines[i]
      const col = Math.floor(i / rows), row = i % rows
      if (col >= cols) break
      const x0 = col * colW + 3, y = row * rowH, h = Math.max(0.6, rowH * 0.7)
      const maxCh = Math.floor((colW - 5) / cw)
      const lead = line.length - line.trimStart().length
      const end = Math.min(line.trimEnd().length, maxCh)
      if (end <= lead) continue
      g.globalAlpha = 0.35; g.fillStyle = COLORS[C.Text]
      g.fillRect(x0 + lead * cw, y, (end - lead) * cw, h)
      g.globalAlpha = 0.85
      for (const [s, e, cls] of this.tokens(i)) {
        if (s >= maxCh) break
        g.fillStyle = COLORS[cls]
        g.fillRect(x0 + s * cw, y, (Math.min(e, maxCh) - s) * cw, h)
      }
    }
    this.bitmap = await createImageBitmap(c)
  }
}

function layoutMini(L: number): Mini {
  const W = MINI_W, H = MINI_H
  // 让每行的高度大约是栏宽的 1/28，短文件不分栏、行高封顶
  let cols = Math.max(1, Math.round(Math.sqrt((L * W) / (28 * H))))
  cols = Math.min(cols, Math.max(1, Math.ceil(L / 40)), 8)
  const rows = Math.max(1, Math.ceil(L / cols))
  const colW = W / cols
  const rowH = Math.min(H / rows, 3.2)
  return { cols, rows, W, H, rowH, colW, cw: Math.min(colW / 80, 3) }
}

// ---------- 加载 ----------

const key = entryRevision
type PendingText = { csv: boolean; changes?: ReadonlySet<string>[] }
type CachedText = { entry: Entry; doc: TextDoc | 'binary'; dirty?: boolean }

function affected(entry: Entry, doc: CachedText['doc'], paths: ReadonlySet<string>) {
  if (!isCsv(entry.name)) return false
  if (paths.has(entry.path + '.schema.json')) return true
  if (doc !== 'binary' && doc.tablePaths) {
    for (const path of doc.tablePaths) if (paths.has(path)) return true
  }
  return false
}

/** 画布用的文本缓存：和缩略图一样按"最近一次需要的帧"排优先级，看不见的请求直接丢 */
export class TextStore {
  private cache = new Map<string, CachedText>()
  private queue = new Map<string, { entry: Entry; frame: number }>()
  private loading = new Map<string, PendingText>()
  private limited = new Set<string>()
  resetView() { this.limited.clear() }
  private disposed = false
  private running = 0
  frame = 0

  constructor(private source: FileSource, private repaint?: () => void) {}

  get pending() { return this.running > 0 || this.queue.size > 0 }

  dispose() {
    this.disposed = true
    this.queue.clear()
    for (const hit of this.cache.values()) this.release(hit.doc)
    this.cache.clear()
  }

  // Keep each existing bitmap alive until its replacement is ready, including
  // when the filesystem watcher delivers another batch during an async read.
  dependenciesChanged(paths: ReadonlySet<string>) {
    for (const hit of this.cache.values()) {
      if (affected(hit.entry, hit.doc, paths)) hit.dirty = true
    }
    for (const task of this.loading.values()) {
      if (task.csv) (task.changes ??= []).push(paths)
    }
  }
  // A relative image may live in a folder outside the loaded tree. On
  // explicit refresh/focus, check those tables without dropping their pixels.
  refreshUnwatched(dirs: Set<string>) {
    for (const hit of this.cache.values()) {
      if (hit.doc === 'binary' || !hit.doc.tablePaths) continue
      for (const path of hit.doc.tablePaths) {
        const parent = path.replace(/[/\\][^/\\]+$/, '') || '/'
        if (dirs.has(parent)) continue
        hit.dirty = true
        this.repaint?.()
        break
      }
    }
  }

  recheckTable(entry: Entry) {
    const hit = this.cache.get(key(entry))
    if (hit) hit.dirty = true
  }

  private release(doc: TextDoc | 'binary') { if (doc !== 'binary') { doc.bitmap?.close(); for (const image of doc.tableImages.values()) image.close() } }

  get(entry: Entry): TextDoc | 'binary' | null {
    const k = key(entry)
    const hit = this.cache.get(k)
    if (hit) {
      this.cache.delete(k)
      this.cache.set(k, hit)
      if (!hit.dirty && hit.entry.csvRevision === entry.csvRevision) return hit.doc
    }
    if (!this.disposed && !this.loading.has(k) && !this.limited.has(k)) {
      this.queue.set(k, { entry, frame: this.frame })
      this.pump()
    }
    return hit?.doc ?? null
  }

  private pump() {
    while (this.running < CONCURRENCY && this.queue.size) {
      let best: string | null = null, bestFrame = -1
      for (const [k, v] of this.queue) {
        if (v.frame < this.frame - STALE_FRAMES) { this.queue.delete(k); continue }
        if (v.frame > bestFrame) { best = k; bestFrame = v.frame }
      }
      if (!best) return
      const { entry } = this.queue.get(best)!
      this.queue.delete(best)
      const task: PendingText = { csv: isCsv(entry.name) }
      this.loading.set(best, task)
      this.running++
      this.load(entry).then(doc => {
        if (this.disposed || task.changes?.some(paths => affected(entry, doc, paths))) { this.release(doc); return }
        const prior = this.cache.get(best)
        if (prior) this.release(prior.doc)
        this.cache.set(best, {entry, doc})
        while (this.cache.size > CAP) {
          const [k, old] = this.cache.entries().next().value!
          this.limited.add(k)
          this.cache.delete(k); this.release(old.doc)
        }
      }).finally(() => {
        this.loading.delete(best)
        this.running--
        if (!this.disposed) { this.repaint?.(); this.pump() }
      })
    }
  }

  private async load(entry: Entry): Promise<TextDoc | 'binary'> {
    try {
      if (isCsv(entry.name) && this.source.readCsv) {
        try {
          const snapshot = await this.source.readCsv(entry.path)
          const doc = new TextDoc(snapshot.text, entry.name, false)
          doc.tableSchema = snapshot.schema
          if (doc.table) doc.tableColumns = csvColumns(doc.table, doc.tableSchema)
          if (doc.table && this.source.csvAttachments) {
            const fields = csvColumns(doc.table, doc.tableSchema).filter(field => field.type === 'attachment')
            const references = [...new Set(doc.table.rows.slice(0, 8).flatMap(row => fields.flatMap(field => csvValues(row[field.index] ?? '').slice(0, 2))))].slice(0, 24)
            const attachments = references.length ? await this.source.csvAttachments(entry.path, references) : []
            if (attachments.length) {
              const dir = entry.path.slice(0, -entry.name.length)
              doc.tablePaths = new Set(attachments.map(a => a.path ?? dir + a.reference))
            }
            await Promise.all(attachments.map(async attachment => {
              if (!attachment.url) return
              try { const response = await fetch(attachment.url); if (response.ok) doc.tableImages.set(attachment.reference, await createImageBitmap(await response.blob(), { resizeWidth: 160, resizeQuality: 'medium' })) } catch { /* Broken images remain visible as attachment labels. */ }
            }))
          }
          await doc.renderMini()
          return doc
        } catch { /* Raw preview remains available when table parsing or metadata fails. */ }
      }
      const res = await fetch(this.source.contentUrl(entry), { headers: { Range: `bytes=0-${PEEK_BYTES - 1}` } })
      const text = decodeText(await res.arrayBuffer())
      if (text === null) return 'binary'
      const doc = new TextDoc(text, entry.name, entry.size > PEEK_BYTES)
      await doc.renderMini()
      return doc
    } catch { return 'binary' }
  }
}

/** 聚焦阅读时读全文（上限 8MB） */
export async function loadFullText(url: string, size: number): Promise<{ text: string; truncated: boolean } | null> {
  const LIMIT = 8 * 1024 * 1024
  const res = await fetch(url, size > LIMIT ? { headers: { Range: `bytes=0-${LIMIT - 1}` } } : undefined)
  const text = decodeText(await res.arrayBuffer())
  return text === null ? null : { text, truncated: size > LIMIT }
}
