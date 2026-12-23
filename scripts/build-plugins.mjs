// npm run plugins:build. Plugins are plain files. Only code shared with the application is bundled, and the result is committed.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
export const shared = { 'plugins/table/ui/csv.js': 'src/plugins/table.ts' }
export async function buildShared(write = true) {
  const root = fileURLToPath(new URL('..', import.meta.url)), made = {}
  for (const [outfile, entry] of Object.entries(shared)) {
    const { outputFiles, } = await build({ absWorkingDir: root, entryPoints: [entry], bundle: true, format: 'iife', globalName: 'Csv', minify: true, target: 'es2022', tsconfig: 'tsconfig.web.json',
      charset: 'utf8', legalComments: 'none', banner: { js: '// Generated from ' + entry + ' by npm run plugins:build' }, outfile, write: false })
    made[outfile] = outputFiles[0].text
    if (write) await (await import('node:fs/promises')).writeFile(new URL('../' + outfile, import.meta.url), made[outfile])
  }
  return made
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await buildShared()
