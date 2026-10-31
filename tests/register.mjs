import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'

// Match the application's TypeScript aliases without changing its Electron module format.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@core/')) {
      return nextResolve(new URL('../src/core/' + specifier.slice(6) + '.ts', import.meta.url).href, context)
    }
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const candidate = new URL(specifier + '.ts', context.parentURL)
      if (existsSync(candidate)) return nextResolve(candidate.href, context)
    }
    return nextResolve(specifier, context)
  },
})
