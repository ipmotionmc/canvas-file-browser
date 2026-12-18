// Only this small, fixed entry point lives outside the EE application archive.
import { app } from 'electron'
import { join } from 'node:path'
import { updateStore, type Release } from './store'
import { runtime } from './protocol'
import { configureProfile } from '../profile'

configureProfile()
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  Reflect.deleteProperty(process.env, 'ELECTRON_RENDERER_URL')
  const disk = require('original-fs') as typeof import('node:fs')
  const base: Release = {
    version: app.getVersion(), runtime: runtime(process.versions.electron),
    publicKey: disk.readFileSync(join(__dirname, 'update-public.pem'), 'utf8'),
  }
  const store = updateStore(disk, join(app.getPath('userData'), 'updates', 'beta-arm64'), base)
  const payload = store.path ?? join(__dirname, 'builtin.asar')
  const main = require(join(payload, 'main/index.js'))
  main.useRelease(store)
}
