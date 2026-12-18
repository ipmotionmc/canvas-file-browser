import { Script } from 'node:vm'
import type { PackageFiles } from './catalog'

// Compile only. Never evaluate the source while inspecting an untrusted package.
function check(name: string, source: string) {
  try { new Script(source, { filename: name }) }
  catch (error) {
    const first = error instanceof Error ? error.stack?.split('\n')[0] ?? name : name
    throw Error(first + ' — ' + String(error))
  }
}

export function validateSources(files: PackageFiles) {
  if (!files.view.trim()) throw Error('Empty view.html')
  for (const [index, match] of [...files.view.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].entries()) {
    if (/\bsrc\s*=/i.test(match[1])) throw Error('Bundle scripts inline in view.html')
    if (/application\/(json|ld\+json)/i.test(match[1])) continue
    const module = /\btype\s*=\s*["']?module\b/i.test(match[1])
    check('view.html script ' + (index + 1), module ? '(async () => {\n' + match[2] + '\n})' : match[2])
  }
  if (files.logic) check('logic.js', files.logic)
  if (files.preview) check('thumbnail.js', files.preview)
}
