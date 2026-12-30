import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import builder from 'electron-builder'
import { buildPayload } from './payload.mjs'
import { productId, validVersion } from '../../src/main/updates/protocol.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const { name, version, productName, description } = JSON.parse(readFileSync(join(root, 'package.json')))
if (!validVersion(version)) throw Error('Invalid release version')
const output = join(root, 'dist/installers')
mkdirSync(output, { recursive: true })
const stage = mkdtempSync(join(root, 'dist/bohu-win-'))
const app = join(stage, 'app')
try {
  // Only package this isolated bootstrap and the same audited payload as macOS.
  mkdirSync(app)
  const servers = await buildPayload(root, join(stage, 'out'), join(app, 'builtin.asar'), 'win32-x64')
  writeFileSync(join(app, 'index.cjs'), "require('./builtin.asar/main/index.js')\n")
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    name, description, productName, version, main: 'index.cjs', author: 'Bohu',
  }))
  await builder.build({
    projectDir: app,
    targets: builder.Platform.WINDOWS.createTarget(['nsis'], builder.Arch.x64),
    publish: 'never',
    config: {
      appId: productId, productName, executableName: 'Bohu',
      directories: { output },
      electronVersion: JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'))).version,
      asar: false, npmRebuild: false, files: ['index.cjs', 'package.json', 'builtin.asar', '!node_modules/**/*'],
      ...(servers && { extraResources: [{ from: servers, to: 'plugins' }] }),
      afterPack: async ({ appOutDir }) => {
        const files = readdirSync(join(appOutDir, 'resources/app')).sort()
        if (files.join() !== 'builtin.asar,index.cjs,package.json') throw Error('Unexpected payload: ' + files.join())
      },
      win: {
        icon: join(root, 'src/brand/app-icon.ico'),
        artifactName: 'Bohu-win-' + version + '-x64.exe',
        signAndEditExecutable: process.platform === 'win32',
      },
      nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, include: join(root, 'scripts/release/installer.nsh') },
    },
  })
} finally {
  rmSync(stage, { force: true, recursive: true })
}
