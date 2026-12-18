// Run after npm run build, on a machine with a display. Use an isolated Electron profile.
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, copyFile, readFile, rm } from 'node:fs/promises'
import electron from 'electron'

const directory = await mkdtemp(join(tmpdir(), 'bohu-desktop-'))
try {
  const outfile = join(directory, 'main', 'smoke.cjs')
  await mkdir(join(directory, 'preload'))
  for (const name of ['index.js', 'plugin.js']) await copyFile('out/preload/' + name, join(directory, 'preload', name))
  await build({
    entryPoints: ['tests/electron/plugins.ts'], bundle: true, platform: 'node', external: ['electron'],
    tsconfig: 'tsconfig.node.json', outfile,
    plugins: [{
      name: 'raw',
      setup(builder) {
        builder.onLoad({ filter: /guest\.ts$/ }, async args => {
          if (args.suffix !== '?guest') return
          const result = await build({ entryPoints: [args.path], platform: 'browser', format: 'iife', bundle: true, minify: true, write: false })
          return { contents: result.outputFiles[0].text, loader: 'text' }
        })
        builder.onLoad({ filter: /\.(js|json|html)$/ }, async args => args.suffix === '?raw'
          ? { contents: await readFile(args.path), loader: 'text' } : undefined)
      },
    }],
  })
  const result = spawnSync(electron, ['--user-data-dir=' + join(directory, 'profile'), outfile], {
    stdio: 'inherit', timeout: 90000,
  })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  await rm(directory, { recursive: true, force: true })
}
