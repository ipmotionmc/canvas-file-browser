import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SecretStore } from './media/settings'

const MAGIC = Buffer.from('bv1:')

/**
 * Encrypts the app's secrets (the 唐伯虎 device token, saved provider keys)
 * with a key of its own, instead of the macOS Keychain: an unsigned build
 * asks for the Mac password every time it reads the Keychain.
 *
 * The key is a file beside the data that only this user can read (0600). That
 * keeps the secrets out of plain sight and out of backups of single files,
 * but a program running as this user can read both, as it could read the
 * Keychain once allowed. Everything stored this way can be revoked: a device
 * token is signed out on the website, a provider key is rotated.
 *
 * Secrets written earlier through the Keychain are still read through it,
 * once, and then written again with this key.
 */
export class FileVault implements SecretStore {
  private key: Buffer

  constructor(dir: string, private legacy?: SecretStore) {
    const file = join(dir, '.secrets.key')
    try {
      this.key = readFileSync(file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.key = randomBytes(32)
      try {
        writeFileSync(file, this.key, { mode: 0o600, flag: 'wx' })
      } catch (raced) {
        // Another window made it first: use that one.
        if ((raced as NodeJS.ErrnoException).code !== 'EEXIST') throw raced
        this.key = readFileSync(file)
      }
    }
    if (this.key.length !== 32) throw new Error('本机密钥文件已损坏：' + file)
    chmodSync(file, 0o600)
  }

  isEncryptionAvailable() { return true }

  encryptString(value: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body])
  }

  decryptString(bytes: Buffer) {
    if (!this.owns(bytes)) {
      if (!this.legacy?.isEncryptionAvailable()) throw new Error('无法读取旧的加密数据')
      return this.legacy.decryptString(bytes)
    }
    const iv = bytes.subarray(4, 16), tag = bytes.subarray(16, 32)
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(bytes.subarray(32)), decipher.final()]).toString('utf8')
  }

  /** A key for somebody else, such as one plugin. It is the same every time and tells nothing about this one or about others. */
  derive(name: string) { return createHmac('sha256', this.key).update('derive ' + name).digest('hex') }

  /** Written by the Keychain before this vault: read it once more, then write it again here. */
  needsRewrite(bytes: Buffer) { return !this.owns(bytes) }

  private owns(bytes: Buffer) { return bytes.length >= 32 && bytes.subarray(0, 4).equals(MAGIC) }
}
