import type * as Fs from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { newer, sha256, verified, type Manifest } from './protocol'

interface State {
  current?: Manifest
  pending?: Manifest
  trial?: boolean
  rejected?: string
  automatic?: boolean
}
export interface Release {
  version: string
  runtime: string
  publicKey: string
}

// Electron's regular fs interprets .asar as a directory. The launcher injects
// original-fs here so every byte is verified before any archive code runs.
export function updateStore(fs: typeof Fs, root: string, base: Release) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const path = join(root, 'state.json')
  let state: State = {}
  try {
    const saved = JSON.parse(fs.readFileSync(path, 'utf8'))
    if (saved && typeof saved === 'object') state = saved
  } catch { /* Empty or damaged state always falls back to the installed app. */ }
  const archive = (m: Manifest) => join(root, m.asarSha256 + '.asar')
  function replace(to: string, data: Buffer | string) {
    const temp = join(root, randomUUID() + '.tmp')
    fs.writeFileSync(temp, data, { flag: 'wx', mode: 0o600, flush: true })
    try { fs.renameSync(temp, to) } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp) }
  }
  function save(next: State) {
    replace(path, JSON.stringify(next))
    state = next
  }
  function usable(candidate: unknown, minimum: string) {
    try {
      const m = verified(candidate, base.publicKey)
      if (m.runtime !== base.runtime || m.force || !newer(m.version, minimum)) return
      const file = archive(m)
      const stat = fs.lstatSync(file)
      if (stat.isFile() && stat.size === m.asarSize && sha256(fs.readFileSync(file)) === m.asarSha256) return m
    } catch { /* Reject missing, truncated, tampered or incompatible payloads. */ }
  }
  const current = usable(state.current, base.version)
  const pending = usable(state.pending, current?.version ?? base.version)
  const selected = (!state.trial && pending) || current
  const version = selected?.version ?? base.version
  const failed = state.trial || (!!state.pending && !pending && newer(state.pending.version, version))
  if (state.pending || state.trial) {
    save(failed
      ? { automatic: state.automatic, current, rejected: state.pending?.version }
      : { automatic: state.automatic, current, pending, trial: !!pending })
  }
  return {
    ...base, version, path: selected && archive(selected),
    get automatic() { return state.automatic !== false },
    get rejected() { return state.rejected },
    setAutomatic(automatic: boolean) { save({ ...state, automatic }) },
    ready() {
      if (state.trial) save({ current: selected, automatic: state.automatic })
      // Keep only the known-good version and the next candidate.
      for (const name of fs.readdirSync(root)) {
        if (!/^[a-f0-9]{64}\.asar$/.test(name)) continue
        if (name === selected?.asarSha256 + '.asar' || name === state.pending?.asarSha256 + '.asar') continue
        try { fs.unlinkSync(join(root, name)) } catch { /* best effort */ }
      }
    },
    stage(candidate: Manifest, data: Buffer) {
      const m = verified(candidate, base.publicKey)
      if (m.runtime !== base.runtime || m.force || !newer(m.version, version) ||
          data.length !== m.asarSize || sha256(data) !== m.asarSha256) throw Error('Invalid application archive')
      replace(archive(m), data)
      save({ current: selected, pending: m, automatic: state.automatic })
    },
  }
}
export type UpdateStore = ReturnType<typeof updateStore>
