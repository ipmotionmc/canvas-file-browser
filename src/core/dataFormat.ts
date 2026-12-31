/**
 * The part of JSON Schema that an extension point can use to say what it wants. Whoever writes a point is not trusted, and
 * this runs in the application itself: there are no patterns, which could take forever, and no references, which could go
 * round in circles. A word that is not known here is refused instead of quietly doing nothing.
 */
export type DataFormat = { [word: string]: unknown }
const words: Record<string, (value: unknown) => boolean> = {
  type: (v) => ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(v as string),
  required: (v) => Array.isArray(v) && v.every((k) => typeof k === 'string'), enum: Array.isArray, const: () => true,
  properties: (v) => isObject(v), additionalProperties: (v) => typeof v === 'boolean' || isObject(v), items: isObject, anyOf: (v) => Array.isArray(v) && v.length > 0,
  minLength: isCount, maxLength: isCount, minItems: isCount, maxItems: isCount, minimum: isNumber, maximum: isNumber, title: isText, description: isText, $schema: isText,
}
function isObject(v: unknown): v is Record<string, unknown> { return !!v && typeof v === 'object' && !Array.isArray(v) }
function isCount(v: unknown) { return Number.isInteger(v) && (v as number) >= 0 }
function isNumber(v: unknown) { return typeof v === 'number' }
function isText(v: unknown) { return typeof v === 'string' }

/** What is wrong with the description itself, if anything. */
export function formatProblem(format: unknown, at = '', depth = 0): string | undefined {
  const where = at || '最外层'
  if (!isObject(format)) return where + '：需要是一个对象'
  if (depth > 12) return where + '：嵌套太深'
  for (const [word, value] of Object.entries(format)) {
    if (!Object.hasOwn(words, word)) return where + '：不支持 ' + word
    if (!words[word](value)) return where + '：' + word + ' 的写法不对'
  }
  const inner: [string, unknown][] = [...Object.entries((format.properties ?? {}) as object), ...(isObject(format.additionalProperties) ? [['*', format.additionalProperties] as [string, unknown]] : []), ...(format.items ? [['[]', format.items] as [string, unknown]] : []), ...((format.anyOf ?? []) as unknown[]).map((f, i): [string, unknown] => ['anyOf ' + (i + 1), f])]
  for (const [name, f] of inner) { const problem = formatProblem(f, at ? at + '.' + name : name, depth + 1); if (problem) return problem }
}
const kind = (v: unknown) => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v
const names: Record<string, string> = { object: '对象', array: '列表', string: '文字', number: '数字', integer: '整数', boolean: '真假值', null: '空值' }
/** Only for a format without a problem of its own. The first thing that does not fit, in words, with where it is. */
export function dataProblem(format: DataFormat, value: unknown, at = 'data'): string | undefined {
  const { type, required, properties, additionalProperties: rest, items, anyOf, minLength = 0, maxLength = Infinity, minItems = 0, maxItems = Infinity, minimum = -Infinity, maximum = Infinity } = format as any
  if (type && !(type === 'integer' ? Number.isInteger(value) : kind(value) === type)) return at + '：需要是' + names[type]
  if ('const' in format && JSON.stringify(value) !== JSON.stringify(format.const)) return at + '：只能是 ' + JSON.stringify(format.const)
  if (format.enum && !(format.enum as unknown[]).some((v) => JSON.stringify(v) === JSON.stringify(value))) return at + '：只能是 ' + (format.enum as unknown[]).map((v) => JSON.stringify(v)).join('、').slice(0, 300)
  if (typeof value === 'string' && (value.length < minLength || value.length > maxLength)) return at + '：长度不对' + (maxLength < Infinity ? '，最多 ' + maxLength + ' 个字' : '')
  if (typeof value === 'number' && !(value >= minimum && value <= maximum)) return at + '：超出范围'
  if (Array.isArray(value)) {
    if (value.length < minItems || value.length > maxItems) return at + '：项数不对'
    if (items) for (const [i, v] of value.entries()) { const problem = dataProblem(items, v, at + '.' + i); if (problem) return problem }
  }
  if (isObject(value)) {
    for (const key of required ?? []) if (!Object.hasOwn(value, key)) return at + '.' + key + '：没有填写'
    for (const [key, v] of Object.entries(value)) {
      const known = properties && Object.hasOwn(properties, key) ? properties[key] : isObject(rest) ? rest : undefined
      if (!known) { if (rest === false) return at + '.' + key + '：不认识'; continue }
      const problem = dataProblem(known, v, at + '.' + key)
      if (problem) return problem
    }
  }
  if (anyOf) { const all = (anyOf as DataFormat[]).map((f) => dataProblem(f, value, at)); if (all.every(Boolean)) return all[0] }
}
