import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Two keys: "update" signs the application and its tools, "plugins" signs only the list of plugins.
const dir = join(homedir(), '.config', 'bohu-release')
const privateFile = name => join(dir, name + '-private.pem')
const publicFileOf = name => new URL('./' + name + '-public.pem', import.meta.url)
export const publicFile = publicFileOf('update')
export const pluginsPublicFile = publicFileOf('plugins')
const encode = publicKey => publicKey.export({ type: 'spki', format: 'pem' })
if (process.argv[2] === '--init') {
  const name = process.argv[3] ?? 'update'
  if (!['update', 'plugins'].includes(name)) throw Error('Unknown key ' + name)
  if (existsSync(publicFileOf(name)) || existsSync(privateFile(name))) throw Error('Existing key found. Restore the matching key, do not rotate silently.')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const pair = generateKeyPairSync('ed25519')
  writeFileSync(privateFile(name), pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  writeFileSync(publicFileOf(name), encode(pair.publicKey), { flag: 'wx' })
}

// CI passes the keys as secrets of the release environment; a release machine keeps them in files.
const { BOHU_UPDATE_PRIVATE_KEY: ciKey, BOHU_PLUGINS_PRIVATE_KEY: ciPluginKey } = process.env
delete process.env.BOHU_UPDATE_PRIVATE_KEY
delete process.env.BOHU_PLUGINS_PRIVATE_KEY

function load(name, given) {
  if (!given && statSync(privateFile(name)).mode & 0o077) throw Error('The ' + name + ' key must be private to the release user')
  const privateKey = createPrivateKey(given || readFileSync(privateFile(name)))
  if (encode(createPublicKey(privateKey)) !== readFileSync(publicFileOf(name), 'utf8')) throw Error('Mismatched ' + name + ' key')
  return privateKey
}
export const signingKey = () => load('update', ciKey)
export const pluginKey = () => load('plugins', ciPluginKey)
