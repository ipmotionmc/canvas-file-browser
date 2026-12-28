import { createHash, verify } from 'node:crypto'
import { installerName, validVersion } from '../../core/macRelease'
import { validNotes } from '../../core/updates'
export { origin, installerName, validVersion, newer } from '../../core/macRelease'

// Files emitted by ee-bin updater --platform=macos_apple. The extra fields
// authenticate the EE metadata and bind it to this app, channel and runtime.
export const productId = 'com.shinghan.bohu'
export const channel = 'beta'
export const platform = 'macos-apple'
export const indexName = 'incremental-latest-macos-apple.json'
export const maxArchive = 64 * 1024 * 1024
export const maxZip = 32 * 1024 * 1024
export const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')
export const runtime = (electron: string) => 'darwin-arm64/ee1/' + electron
export const zipName = (version: string) => 'app-' + platform + '-' + version + '.zip'

export interface Manifest {
  version: string
  file: string
  size: number
  sha1: string
  fullFile: { fileName: string; size: number; sha512: string }
  force: boolean
  releaseDate: string
  product: string
  channel: string
  platform: string
  runtime: string
  sha256: string
  asarSha256: string
  asarSize: number
  signature: string
  /** What changed, shown before and after the update. Signed with the rest. */
  notes?: string
}
export function verified(value: unknown, publicKey: string): Manifest {
  if (!value || typeof value !== 'object') throw Error('Missing release')
  const { signature, ...m } = value as Manifest
  if (typeof signature !== 'string' || !verify(null, Buffer.from(JSON.stringify(m)), publicKey, Buffer.from(signature, 'base64')))
    throw Error('Invalid release signature')
  if (m.product !== productId || m.platform !== platform || m.channel !== channel ||
    !validVersion(m.version) || m.file !== zipName(m.version) || m.fullFile?.fileName !== installerName(m.version) ||
    typeof m.force !== 'boolean' || typeof m.runtime !== 'string' || !validNotes(m.notes) ||
    !Number.isSafeInteger(m.size) || m.size < 1 || m.size > maxZip ||
    !Number.isSafeInteger(m.asarSize) || m.asarSize < 1 || m.asarSize > maxArchive ||
    ![m.sha256, m.asarSha256].every(s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)))
    throw Error('Incompatible release manifest')
  return value as Manifest
}
