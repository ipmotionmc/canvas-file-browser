// Formula fields. They are computed in memory from the records on screen and never become part of the file.
//   {字段}            the field of this record, by name            {关联.字段}   that field of every linked record
//   + - * / %  &      arithmetic, joining text                      = != < <= > >=  && || !
// Several values are a list. Functions that add up or count take lists as well as single values.
class FormulaError extends Error { constructor(code, detail) { super(detail ?? code); this.code = code } }
const wrong = (code, detail) => { throw new FormulaError(code, detail) }
const flat = (values) => values.flat(Infinity)
const given = (values) => flat(values).filter((v) => v !== null && v !== '' && v !== undefined)
const asDate = (v) => { if (v instanceof Date) return v; if (typeof v === 'string' && /T.*(?:Z|[+-]\d\d:?\d\d)$/.test(v.trim())) { const d = new Date(v.trim()); if (!Number.isNaN(+d)) return d } const one = Array.isArray(v) && v.length === 1 ? v[0] : v; if (one instanceof Date) return one; const m = typeof one === 'string' && /^(\d{4})\D+(\d{1,2})\D+(\d{1,2})(?:日)?(?:[ T](\d{1,2}):(\d{2}))?/.exec(one.trim()); return m ? new Date(+m[1], m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) : null }
function asNumber(v) {
  if (Array.isArray(v)) return v.length > 1 ? wrong('#VALUE!', '这里需要一个数，得到的是多个值') : v.length ? asNumber(v[0]) : 0
  if (v === null || v === undefined || v === '') return 0
  if (typeof v === 'boolean') return +v
  if (typeof v === 'number') return v
  const text = String(v).trim(), n = /%$/.test(text) ? Number(text.slice(0, -1)) / 100 : Number(text)
  return v instanceof Date || !text || !Number.isFinite(n) ? wrong('#VALUE!', '「' + asText(v) + '」不是数字') : n
}
const neat = (n) => Number.isFinite(n) ? String(+n.toFixed(6)) : wrong('#DIV/0!', '除数为 0')
const isoDay = (d) => { const day = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); return d.getHours() || d.getMinutes() ? day + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : day }
function asText(v) {
  if (v === null || v === undefined) return ''
  if (Array.isArray(v)) return v.map(asText).join(', ')
  return typeof v === 'number' ? neat(v) : v instanceof Date ? isoDay(v) : String(v)
}
const asBool = (v) => Array.isArray(v) ? v.some(asBool) : typeof v === 'string' ? v.trim() !== '' && !/^(false|no|否|✗|×|☐)$/i.test(v.trim()) : v instanceof Date || !!v
const day = 86400000, whole = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const dated = (v) => asDate(v) ?? wrong('#VALUE!', '「' + asText(v) + '」不是日期')
const numbers = (values) => given(values).map(asNumber)
function order2(a, b) {
  const x = asDate(a), y = asDate(b)
  if ((a instanceof Date || b instanceof Date) && x && y) return x - y
  const n = Number(asText(a).replace(/%$/, 'e-2')), m = Number(asText(b).replace(/%$/, 'e-2'))
  if (asText(a).trim() && asText(b).trim() && Number.isFinite(n) && Number.isFinite(m)) return n - m
  if (typeof a === 'boolean' || typeof b === 'boolean') return +asBool(a) - +asBool(b)
  return asText(a).localeCompare(asText(b), 'zh-CN', { numeric: true })
}
const same = (a, b) => Array.isArray(a) ? a.length ? a.some((v) => same(v, b)) : asText(b) === '' : Array.isArray(b) ? same(b, a) : typeof a === 'boolean' || typeof b === 'boolean' ? asBool(a) === asBool(b) : asText(a) === asText(b) || (order2(a, b) === 0 && asText(a) !== '' && asText(b) !== '')

/** name: [fewest arguments, most, group, usage, what it does, how] */
const formulas = {
  SUM: [1, 99, '数值', 'SUM(值, …)', '求和', (...a) => numbers(a).reduce((s, n) => s + n, 0)],
  AVERAGE: [1, 99, '数值', 'AVERAGE(值, …)', '平均值', (...a) => { const n = numbers(a); return n.length ? n.reduce((s, v) => s + v, 0) / n.length : null }],
  MIN: [1, 99, '数值', 'MIN(值, …)', '最小值，也可用于日期', (...a) => pickBy(a, (x, y) => order2(x, y) < 0)],
  MAX: [1, 99, '数值', 'MAX(值, …)', '最大值，也可用于日期', (...a) => pickBy(a, (x, y) => order2(x, y) > 0)],
  COUNT: [1, 99, '数值', 'COUNT(值, …)', '不为空的个数', (...a) => given(a).length],
  ROUND: [1, 2, '数值', 'ROUND(数, 小数位)', '四舍五入', (n, d = 0) => { const f = 10 ** asNumber(d); return Math.round(asNumber(n) * f + Number.EPSILON) / f }],
  ABS: [1, 1, '数值', 'ABS(数)', '绝对值', (n) => Math.abs(asNumber(n))],
  INT: [1, 1, '数值', 'INT(数)', '向下取整', (n) => Math.floor(asNumber(n))],
  CEILING: [1, 1, '数值', 'CEILING(数)', '向上取整', (n) => Math.ceil(asNumber(n))],
  MOD: [2, 2, '数值', 'MOD(数, 除数)', '取余', (n, d) => asNumber(d) ? asNumber(n) % asNumber(d) : wrong('#DIV/0!', '除数为 0')],
  IF: [2, 3, '逻辑', 'IF(条件, 成立, 不成立)', '条件判断', null],
  AND: [1, 99, '逻辑', 'AND(条件, …)', '全部成立', (...a) => a.every(asBool)],
  OR: [1, 99, '逻辑', 'OR(条件, …)', '任一成立', (...a) => a.some(asBool)],
  NOT: [1, 1, '逻辑', 'NOT(条件)', '取反', (v) => !asBool(v)],
  ISBLANK: [1, 1, '逻辑', 'ISBLANK(值)', '是否为空', (v) => !given([v]).length],
  CONTAINS: [2, 2, '文本', 'CONTAINS(文本, 查找)', '是否包含，不区分大小写', (v, w) => asText(v).toLowerCase().includes(asText(w).toLowerCase())],
  JOIN: [1, 2, '文本', 'JOIN(多个值, 分隔符)', '合成一段文本', (v, by = '、') => given([v]).map(asText).join(asText(by))],
  CONCATENATE: [1, 99, '文本', 'CONCATENATE(文本, …)', '拼接文本，也可以用 &', (...a) => a.map(asText).join('')],
  LEN: [1, 1, '文本', 'LEN(文本)', '字数', (v) => [...asText(v)].length],
  LEFT: [2, 2, '文本', 'LEFT(文本, 个数)', '取前几个字', (v, n) => [...asText(v)].slice(0, Math.max(0, asNumber(n))).join('')],
  RIGHT: [2, 2, '文本', 'RIGHT(文本, 个数)', '取后几个字', (v, n) => asNumber(n) > 0 ? [...asText(v)].slice(-asNumber(n)).join('') : ''],
  MID: [3, 3, '文本', 'MID(文本, 起始, 个数)', '取中间几个字，从 1 开始', (v, s, n) => [...asText(v)].slice(Math.max(0, asNumber(s) - 1), Math.max(0, asNumber(s) - 1) + Math.max(0, asNumber(n))).join('')],
  PAD: [2, 3, '文本', 'PAD(值, 位数, 补位)', '左侧补齐，默认补 0', (v, n, c = '0') => asText(v).padStart(Math.min(200, asNumber(n)), asText(c) || '0')],
  FIND: [2, 2, '文本', 'FIND(查找, 文本)', '所在位置，找不到为 0', (w, v) => asText(v).indexOf(asText(w)) + 1],
  SUBSTITUTE: [3, 3, '文本', 'SUBSTITUTE(文本, 旧, 新)', '替换内容', (v, a, b) => asText(a) ? asText(v).split(asText(a)).join(asText(b)) : asText(v)],
  TRIM: [1, 1, '文本', 'TRIM(文本)', '去掉首尾空白', (v) => asText(v).trim()],
  UPPER: [1, 1, '文本', 'UPPER(文本)', '转大写', (v) => asText(v).toUpperCase()],
  LOWER: [1, 1, '文本', 'LOWER(文本)', '转小写', (v) => asText(v).toLowerCase()],
  TODAY: [0, 0, '日期', 'TODAY()', '今天', () => whole(new Date())],
  NOW: [0, 0, '日期', 'NOW()', '现在', () => new Date()],
  YEAR: [1, 1, '日期', 'YEAR(日期)', '年', (d) => dated(d).getFullYear()],
  MONTH: [1, 1, '日期', 'MONTH(日期)', '月', (d) => dated(d).getMonth() + 1],
  DAY: [1, 1, '日期', 'DAY(日期)', '日', (d) => dated(d).getDate()],
  WEEKDAY: [1, 1, '日期', 'WEEKDAY(日期)', '星期几，1 为周一', (d) => (dated(d).getDay() + 6) % 7 + 1],
  DAYS: [2, 2, '日期', 'DAYS(结束, 开始)', '相差天数，也可以直接相减', (a, b) => Math.round((whole(dated(a)) - whole(dated(b))) / day)],
  WORKDAY: [2, 2, '日期', 'WORKDAY(开始, 天数)', '几个工作日之后，跳过周末', (d, n) => { const at = whole(dated(d)), step = asNumber(n) < 0 ? -1 : 1; let left = Math.min(10000, Math.abs(Math.trunc(asNumber(n)))); while (left) { at.setDate(at.getDate() + step); if (at.getDay() % 6) left-- } return at }],
  ALL: [1, 1, '整表', 'ALL({字段})', '所有记录的这个字段，例如 {时长} / SUM(ALL({时长}))', null],
  LINKED: [1, 2, '整表', 'LINKED("文件.csv", "字段")', '另一张表里关联到这条记录的所有记录，省略字段时取名称', null],
}
function pickBy(values, better) { let best = null; for (const v of given(values)) if (best === null || better(v, best)) best = v; return typeof best === 'string' && best.trim() && Number.isFinite(Number(best)) ? Number(best) : best }

function tokens(text) {
  const list = [], at = /\s+|(\d+\.?\d*|\.\d+)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|“([^”]*)”|\{([^{}]+)\}|([\p{L}_][\p{L}\d_]*)|(&&|\|\||<>|!=|<=|>=|==|[-+*/%&=<>!(),，（）])/uy
  while (at.lastIndex < text.length) {
    const from = at.lastIndex, m = at.exec(text)
    if (!m) wrong('#ERROR!', text[from] === '{' ? '字段名缺少 }' : /["'“]/.test(text[from]) ? '文本缺少结束的引号' : '无法识别「' + text[from] + '」')
    const [, n, a, b, c, field, name, op] = m
    if (n !== undefined) list.push({ k: 'value', v: Number(n) })
    else if ((a ?? b ?? c) !== undefined) list.push({ k: 'value', v: (a ?? b ?? c).replace(/\\(.)/g, (_, ch) => ch === 'n' ? '\n' : ch) })
    else if (field !== undefined) list.push({ k: 'field', v: field.trim() })
    else if (name !== undefined) list.push(/^(true|false)$/i.test(name) ? { k: 'value', v: /^true$/i.test(name) } : { k: 'name', v: name.toUpperCase(), text: name })
    else if (op !== undefined) list.push({ k: 'op', v: { '，': ',', '（': '(', '）': ')', '==': '=', '<>': '!=' }[op] ?? op })
  }
  return list
}
const levels = [['||'], ['&&'], ['=', '!=', '<', '<=', '>', '>='], ['&'], ['+', '-'], ['*', '/', '%']]
const calc = {
  '=': same, '!=': (a, b) => !same(a, b), '<': (a, b) => order2(a, b) < 0, '<=': (a, b) => order2(a, b) <= 0, '>': (a, b) => order2(a, b) > 0, '>=': (a, b) => order2(a, b) >= 0, '&': (a, b) => asText(a) + asText(b),
  // A date plus a number is a later day, and two dates are apart by a number of days.
  '+': (a, b) => a instanceof Date ? shifted(a, asNumber(b)) : b instanceof Date ? shifted(b, asNumber(a)) : asNumber(a) + asNumber(b),
  '-': (a, b) => a instanceof Date ? b instanceof Date ? Math.round((a - b) / day * 100) / 100 : asDate(b) && typeof b !== 'number' ? Math.round((a - asDate(b)) / day) : shifted(a, -asNumber(b)) : asNumber(a) - asNumber(b),
  '*': (a, b) => asNumber(a) * asNumber(b), '/': (a, b) => asNumber(b) ? asNumber(a) / asNumber(b) : wrong('#DIV/0!', '除数为 0'), '%': (a, b) => asNumber(b) ? asNumber(a) % asNumber(b) : wrong('#DIV/0!', '除数为 0'),
}
function shifted(d, days) { const at = new Date(d); at.setDate(at.getDate() + Math.trunc(days)); at.setTime(at.getTime() + Math.round((days % 1) * day)); return at }
/**
 * Reads a formula once. The result runs for a record with an environment:
 * field(name), all(name), linked(file, field), and once(key, run) for what is the same for every record.
 */
function compileFormula(text) {
  const list = tokens(text), fields = new Set()
  // Parts that do not depend on the record, such as SUM(ALL({时长})), run once instead of once per record.
  const steady = new WeakSet(), mark = (run, ...parts) => { if (parts.every((p) => steady.has(p))) steady.add(run); return run }
  let i = 0, wide = false
  const next = (v) => list[i]?.k === 'op' && list[i].v === v && ++i
  const need = (v) => next(v) || wrong('#ERROR!', list[i] ? '这里应为「' + v + '」' : '公式不完整，缺少「' + v + '」')
  const binary = (level) => {
    if (level === levels.length) return unary()
    let left = binary(level + 1)
    for (;;) {
      const op = list[i]?.k === 'op' && levels[level].includes(list[i].v) ? list[i++].v : null
      if (!op) return left
      const a = left, b = binary(level + 1), run = calc[op]
      left = mark(op === '&&' ? (e) => asBool(a(e)) && asBool(b(e)) : op === '||' ? (e) => asBool(a(e)) || asBool(b(e)) : (e) => run(a(e), b(e)), a, b)
    }
  }
  const unary = () => {
    if (next('-')) { const a = unary(); return mark((e) => -asNumber(a(e)), a) }
    if (next('+')) return unary()
    if (next('!')) { const a = unary(); return (e) => !asBool(a(e)) }
    return primary()
  }
  const primary = () => {
    if (next('(')) { const a = binary(0); need(')'); return a }
    const t = list[i++]
    if (!t) wrong('#ERROR!', '公式不完整')
    if (t.k === 'value') return mark(() => t.v)
    if (t.k === 'field') { fields.add(t.v); return (e) => e.field(t.v) }
    if (t.k !== 'name') wrong('#ERROR!', '「' + t.v + '」的位置不对')
    const known = formulas[t.v]
    if (!known) wrong('#NAME?', list[i]?.v === '(' ? '没有函数 ' + t.text : '「' + t.text + '」需要写成 {' + t.text + '} 或 "' + t.text + '"')
    need('(')
    const from = i, args = []
    if (!next(')')) { do args.push(binary(0)); while (next(',')); need(')') }
    if (args.length < known[0] || args.length > known[1]) wrong('#ERROR!', t.v + ' 的参数个数不对，应为 ' + known[3])
    if (t.v === 'IF') return (e) => asBool(args[0](e)) ? args[1](e) : args[2] ? args[2](e) : null
    if (t.v === 'ALL') { wide = true; const f = list[from]; if (f.k !== 'field' || list[from + 1].v !== ')') wrong('#ERROR!', 'ALL 里只能填一个字段'); return mark((e) => e.all(f.v)) }
    if (t.v === 'LINKED') { wide = true; return (e) => e.linked(asText(args[0](e)), args[1] && asText(args[1](e))) }
    const call = (e) => known[5](...args.map((a) => a(e)))
    return args.length && args.every((a) => steady.has(a)) ? mark((e) => e.once(call, () => call(e))) : call
  }
  if (!list.length) wrong('#ERROR!', '请输入公式')
  const run = binary(0)
  if (i < list.length) wrong('#ERROR!', '「' + (list[i].text ?? list[i].v) + '」前面缺少运算符')
  return { run, fields: [...fields], wide }
}
/** Follows a renamed field. Text in quotes is left alone. */
const renameInFormula = (text, from, to) => text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\{([^{}]+)\}/g, (all, field) => {
  if (field === undefined) return all
  const name = field.trim()
  return name === from ? '{' + to + '}' : name.startsWith(from + '.') ? '{' + to + name.slice(from.length) + '}' : all
})
