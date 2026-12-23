import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, unlinkSync, rmSync } from 'node:fs'
import { z } from 'zod'
import type { MediaSettings } from '@core/mediaSettings'
import { channelSchema, legacyVideoChannel } from './providers/contracts'
import type { MediaCredentials } from './credentials'

export interface SecretStore {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
  getSelectedStorageBackend?(): string
  /** Bytes an older store wrote: read once, then written again with this one. */
  needsRewrite?(value: Buffer): boolean
}
const secret = z.string().trim().min(8).max(4096).regex(/^[!-~]+$/)
const patch = z.strictObject({
  imageProvider: channelSchema,
  videoProvider: channelSchema,
  ppio: secret.optional(),
  novita: secret.optional(),
  storage: z.strictObject({
    accountId: z.string().trim().regex(/^[a-f0-9]{32}$/i),
    accessKeyId: secret, secretAccessKey: secret,
    bucket: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
  }).optional(),
})

// Never persist the host's .env values, echo pasted keys, or include validation
// diagnostics in IPC errors. The renderer only learns which fields are configured.
export class MediaSettingsStore {
  readonly path: string
  private local?: z.infer<typeof patch>
  private locked = false
  constructor(dir: string, private host: MediaCredentials, private vault: SecretStore) {
    this.path = join(dir, '.media-keys.enc')
    try {
      const bytes = readFileSync(this.path)
      if (!this.canEncrypt()) throw Error('Unavailable')
      this.local = patch.parse(JSON.parse(vault.decryptString(bytes)))
      if (vault.needsRewrite?.(bytes)) this.write(this.local)
    } catch (e) {
      this.locked = (e as NodeJS.ErrnoException).code !== 'ENOENT'
    }
  }
  private canEncrypt() {
    return this.vault.isEncryptionAvailable() &&
      (process.platform !== 'linux' || this.vault.getSelectedStorageBackend?.() !== 'basic_text')
  }
  get credentials(): MediaCredentials { return { ...this.host, ...this.local } }
  status(error?: MediaSettings['error']): MediaSettings {
    const c = this.credentials
    return {
      imageProvider: c.imageProvider ?? 'ppio',
      videoProvider: c.videoProvider ?? (c.ppio || c.novita ? legacyVideoChannel : 'ppio'),
      ppio: !!c.ppio, novita: !!c.novita, storage: !!c.storage,
      saved: !!this.local || this.locked, locked: this.locked, error,
    }
  }
  // Synchronous commit keeps a new submission from starting between the busy
  // check and switching providers. The file contains only a few KB of ciphertext.
  save(input: unknown): MediaSettings {
    if (input === null) {
      try {
        rmSync(this.path, { force: true })
        this.local = undefined
        this.locked = false
        return this.status()
      } catch { return this.status('storage') }
    }
    const result = patch.safeParse(input)
    if (!result.success) return this.status('invalid')
    const next = { ...this.local, ...result.data }
    const c = { ...this.host, ...next }
    if (!c[next.imageProvider] && !c[next.videoProvider]) return this.status('invalid')
    try {
      if (this.locked || !this.canEncrypt()) return this.status('storage')
      this.write(next)
      this.local = next
      return this.status()
    } catch {
      return this.status('storage')
    }
  }
  private write(value: z.infer<typeof patch>) {
    const temp = this.path + '.' + randomUUID()
    try {
      writeFileSync(temp, this.vault.encryptString(JSON.stringify(value)), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(temp, this.path)
    } catch (error) {
      try { unlinkSync(temp) } catch { /* No temporary file. */ }
      throw error
    }
  }
}
