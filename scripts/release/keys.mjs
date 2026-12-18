import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const dir = join(homedir(), '.config', 'bohu-release')
const key = join(dir, 'update-private.pem')
export const publicFile = new URL('./update-public.pem', import.meta.url)
const encode = publicKey => publicKey.export({ type: 'spki', format: 'pem' })
if (process.argv[2] === '--init') {
  if (existsSync(publicFile) || existsSync(key)) throw Error('Existing key found. Restore the matching key, do not rotate silently.')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const pair = generateKeyPairSync('ed25519')
  writeFileSync(key, pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  writeFileSync(publicFile, encode(pair.publicKey), { flag: 'wx' })
}

export function signingKey() {
  if (statSync(key).mode & 0o077) throw Error('Update key must be private to the release user')
  const privateKey = createPrivateKey(readFileSync(key))
  if (encode(createPublicKey(privateKey)) !== readFileSync(publicFile, 'utf8')) throw Error('Mismatched update key')
  return privateKey
}
