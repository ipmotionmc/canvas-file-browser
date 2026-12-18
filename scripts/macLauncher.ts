import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRODUCT_NAME } from '../src/core/brand'

// Finder and the Dock use the native bundle name, even after app.setName().
// This local launcher uses the checkout's build and dependencies, including HMR.
// Never modify npm's Electron.app or copy the project and its secrets into it.
export function macLauncher(root: string) {
  const dist = join(root, 'dist/mac')
  const target = join(dist, PRODUCT_NAME + '.app')
  const executable = join(target, 'Contents/MacOS', PRODUCT_NAME)
  const electron = join(root, 'node_modules/electron/dist')
  const icon = join(root, 'src/brand/app-icon.icns')
  const { name, version, main } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const entry = join(root, main)
  const stamp = join(dist, '.launcher')
  const hash = createHash('sha256')
    .update(JSON.stringify([name, version, entry, PRODUCT_NAME, process.arch]))
    .update(readFileSync(join(electron, 'version')))
    .update(readFileSync(join(root, 'scripts/macLauncher.ts')))
    .update(readFileSync(icon)).digest('hex')
  if (existsSync(executable) && existsSync(stamp) && readFileSync(stamp, 'utf8') === hash) return executable

  mkdirSync(dist, { recursive: true })
  const stage = mkdtempSync(join(dist, '.build-'))
  try {
    const bundle = join(stage, PRODUCT_NAME + '.app')
    const app = prepareMacBundle(root, bundle, version, 'local.bohu.studio')
    writeFileSync(join(app, 'package.json'), JSON.stringify({ name, productName: PRODUCT_NAME, version, main: 'index.cjs' }))
    writeFileSync(join(app, 'index.cjs'), 'require(' + JSON.stringify(entry) + ')\n')
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle])

    if (existsSync(target)) renameSync(target, join(stage, 'previous.app'))
    renameSync(bundle, target)
    writeFileSync(stamp, hash)
    return executable
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

// Both local and distributable apps share the same native shell and artwork.
// Their entry points, bundle identifiers and dependencies stay separate.
export function prepareMacBundle(root: string, bundle: string, version: string, id: string) {
  const electron = join(root, 'node_modules/electron/dist')
  const icon = join(root, 'src/brand/app-icon.icns')
  execFileSync('/usr/bin/ditto', [join(electron, 'Electron.app'), bundle])
  const contents = join(bundle, 'Contents')
  const resources = join(contents, 'Resources')
  function renameApp(dir: string, original: string, label: string, identifier: string) {
    const plist = join(dir, 'Info.plist')
    renameSync(join(dir, 'MacOS', original), join(dir, 'MacOS', label))
    for (const [key, value] of Object.entries({
      CFBundleName: label, CFBundleDisplayName: label, CFBundleExecutable: label,
      CFBundleIdentifier: identifier, CFBundleShortVersionString: version, CFBundleVersion: version,
    })) execFileSync('/usr/bin/plutil', ['-replace', key, '-string', value, plist])
  }
  renameApp(contents, 'Electron', PRODUCT_NAME, id)
  const frameworks = join(contents, 'Frameworks')
  for (const helper of readdirSync(frameworks).filter(file => /^Electron Helper.*\.app$/.test(file))) {
    const label = helper.slice(0, -4).replace('Electron', PRODUCT_NAME)
    const path = join(frameworks, helper)
    renameApp(join(path, 'Contents'), helper.slice(0, -4), label, id + '.helper')
    renameSync(path, join(frameworks, label + '.app'))
  }
  copyFileSync(icon, join(resources, 'electron.icns'))
  const app = join(resources, 'app')
  mkdirSync(app)
  return app
}
