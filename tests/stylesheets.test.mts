import { test } from 'node:test'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'

/** Splits at a character outside parentheses and brackets. */
function split(text: string, at: RegExp) {
  const parts = ['']
  let depth = 0
  for (const c of text) {
    if ('(['.includes(c)) depth++
    if (')]'.includes(c)) depth--
    if (!depth && at.test(c)) parts.push('')
    else parts[parts.length - 1] += c
  }
  return parts.map(p => p.trim()).filter(Boolean)
}
const nameless = (compound: string) => {
  const alternatives = /^:(?:is|where)\((.*)\)$/s.exec(compound)?.[1]
  if (alternatives) return split(alternatives, /,/).some(one => nameless(split(one, /[\s>+~]/).at(-1)!))
  return !/[.#\w[]/.test(compound.replace(/::?[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?/g, ''))
}
/** Whether any insertion into the page can make the browser style all of it again. */
export const stylesEverything = (selector: string) => split(selector, /,/).some(one => {
  const compounds = split(one, /[\s>+~]/)
  return compounds.slice(0, -1).some(c => c.includes(':has(')) && nameless(compounds.at(-1)!)
})

test('a rule that looks inside with :has() names what it changes', () => {
  assert.ok(stylesEverything('.a:has(.b) > :not(#c)'))
  assert.ok(stylesEverything('.a:has(.b) :is(.c>:not(.d), .e)'))
  assert.ok(stylesEverything('.x, .a:has(.b:not(.c)) *'))
  assert.ok(!stylesEverything('.a:has(.b) .c:not(.d)')); assert.ok(!stylesEverything('.a:has(.b)')); assert.ok(!stylesEverything('.a > :not(#c)'))
  for (const file of globSync('src/renderer/**/*.css')) {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const [, selector] of css.matchAll(/([^{};]+)\{/g)) if (!selector.trim().startsWith('@')) assert.ok(!stylesEverything(selector), file + ': ' + selector.trim())
  }
})
