import { cloud, rpc, type DirectoryHost } from './cloud'
import { CLOUD_ROOT, cloudUrl } from '@core/cloud'
import { entryRevision, type Entry } from '@core/types'
import { DirectorySource } from './directorySource'
import { pluginPicture } from '../plugins/picture'

export const desktop = typeof window !== 'undefined' && !!window.desktop
/** The client window: system dialogs, Finder, trash, built-in browser, recording and updates. The local
 * browser edition has the same files and agents without these, so their entries are hidden. */
export const native = desktop && window.desktop.shell === 'electron'
/** A phone that the client let in. It follows the project that is open on the computer. */
export const phone = desktop && window.desktop.shell === 'phone'
export const assetUrl = (kind: 'local' | 'agent-image', path: string) => (desktop ? window.desktop.assets : 'cfb://') + kind + '/' + path
export const host: DirectoryHost = desktop ? window.desktop : cloud

// Both runtimes share the same explicit submit action. Saving a file never submits it.
type SeedHost = Omit<Window['desktop']['seeds'], 'snapshot' | 'renew' | 'transcribe'> &
  /** The web version keeps every attempt, so trying again opens a new node there. */
  Partial<Pick<Window['desktop']['seeds'], 'renew' | 'transcribe'>>
export const seedHost: SeedHost = desktop ? window.desktop.seeds : {
  jobs: (root) => rpc('projectJobs',root),
  capabilities: () => rpc('mediaCapabilities'),
  submit: (path, seed) => rpc('submitSeed', path, seed),
  resume: (id) => rpc('resumeSeed', id),
  save: (dir, seed) => rpc('saveSeed', dir, seed),
  update: (path, expected, next) => rpc('updateSeed', path, expected, next),
  attach: (path, seed) => rpc('attachSeed', path, seed),
  history: (path) => rpc('mediaHistory', path),
}

// Cloud seed paths stay account-relative even when a subfolder is the canvas root.
export const assetRoot = (project: string) => desktop ? project : CLOUD_ROOT

export async function initialProject() {
  const home = await host.root()
  if (home && !desktop) {
    try {
      const saved = JSON.parse(sessionStorage.getItem('canvas-project') || 'null')
      if (saved?.home === home.id && typeof saved.id === 'string') {
        if (saved.id === home.id) return home
        const entry = await rpc('locate', saved.id)
        if (entry?.kind === 'dir' && entry.id === saved.id) return entry
      }
    } catch { /* Missing or expired bookmark. */ }
  }
  return home
}

function contentUrl(entry: Entry) {
  const url = desktop ? assetUrl('local', encodeURIComponent(entry.path)) + '?' : cloudUrl(entry.path) + '&'
  return url + 'v=' + encodeURIComponent(entryRevision(entry))
}
export const directorySource = new DirectorySource(host, contentUrl, async path => {
  const history = await seedHost.history(path)
  return history.hash
}, desktop ? window.desktop.listUpdates : undefined,
  desktop ? undefined : (from, target) => rpc('readBranch', from, target),
  desktop ? undefined : {
    overview: path => rpc('canvasOverview', path, Intl.DateTimeFormat().resolvedOptions().timeZone),
    files: (path, index, { offset, count }) => rpc('canvasFiles', path, index.directory, index.version, { offset, count }),
    position: (path, index) => rpc('canvasPosition', path, index.directory, index.version),
  }, desktop ? pluginPicture : undefined)
