import { execFileSync } from 'node:child_process'
import { readFileSync, copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createPackage, listPackage } from '@electron/asar'
import { build } from 'esbuild'

export const shared = root => ({ nodePaths: [join(root, 'node_modules')], bundle: true, platform: 'node', format: 'cjs', target: 'node22', tsconfig: join(root, 'tsconfig.node.json') })

export async function buildPayload(root, out, asar) {
  // Build in an empty directory. Do not refresh a running local HMR launcher.
  execFileSync(process.execPath, [join(root, 'node_modules/electron-vite/bin/electron-vite.js'), 'build', '--outDir', out], {
    cwd: root, stdio: 'inherit',
    env: { ...process.env, ELECTRON_EXEC_PATH: process.execPath },
  })
  const main = join(out, 'main/index.js')
  await build({ ...shared(root), entryPoints: [main], outfile: main, allowOverwrite: true, minify: true,
    external: ['electron', '@anthropic-ai/claude-agent-sdk'], legalComments: 'eof' })
  // The SDK loads the user's own Claude CLI. Keep ESM imports intact, without bundling a CLI.
  const sdk = 'node_modules/@anthropic-ai/claude-agent-sdk'
  mkdirSync(join(out, sdk), { recursive: true })
  for (const file of readdirSync(join(root, sdk))) {
    if (file === 'package.json' || file === 'LICENSE.md' || file.endsWith('.mjs'))
      copyFileSync(join(root, sdk, file), join(out, sdk, file))
  }
  await createPackage(out, asar)
  if (listPackage(asar).some(file => /\.(?:sqlite|pem|map|key)$|\/\.env|\/\.git\//.test(file.replaceAll('\\', '/'))) ||
      readFileSync(asar).includes(Buffer.from(root))) throw Error('Unexpected local files in app payload')
}
