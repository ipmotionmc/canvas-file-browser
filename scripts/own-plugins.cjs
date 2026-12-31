// Our plugins for the scripts that open the client. They are not part of the application, so this publishes the ones
// from the repository to a folder: packed and signed the way the real ones are, with a key made for this run. Nothing
// here asks the real server.
const { execFileSync } = require('node:child_process')
const { cpSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { join } = require('node:path')

/**
 * @param {string} to a folder of the test: `cdn` is what the server has, `files` the plugins themselves. Again with the
 * same folder, it adds versions to the list.
 * @param {{ ids?: string[], change?: (manifest: any) => any }} options
 * @returns {{ publicKey: string, cdn: string, files: string }}
 */
function publish(to, { ids = ['cut', 'table', 'subtitles', 'webpage'], change } = {}) {
  const root = join(__dirname, '..'), files = join(to, 'plugins'), cdn = join(to, 'cdn')
  const node = (code, ...args) => execFileSync('node', ['--experimental-transform-types', '--import', './tests/register.mjs', '--input-type=module', '-e', code, ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  mkdirSync(cdn, { recursive: true })
  node(`(await import('./scripts/build-editor.mjs')).copyPlugins(process.argv.at(-1))`, files)
  if (change) for (const id of ids) {
    const file = join(files, id, 'plugin.json')
    writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, 'utf8')))))
  }
  const publicKey = node(`
    import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
    import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
    const { pack, withRelease } = await import('./scripts/release/pluginPackage.mjs'), { contents } = await import('./src/main/plugins/store.ts'), { lintManifest, opensOf, requiredPermissions } = await import('./src/core/plugins.ts')
    const [files, cdn, ...ids] = process.argv.slice(1), file = cdn + '/../key.pem', key = existsSync(file) ? createPrivateKey(readFileSync(file)) : generateKeyPairSync('ed25519').privateKey
    writeFileSync(file, key.export({ type: 'pkcs8', format: 'pem' }))
    let list
    if (existsSync(cdn + '/index.json')) { const { signature, ...known } = JSON.parse(readFileSync(cdn + '/index.json', 'utf8')); list = known }
    for (const id of ids) {
      const { manifest } = lintManifest(JSON.parse(readFileSync(files + '/' + id + '/plugin.json', 'utf8')), () => true), data = pack(files + '/' + id, id)
      mkdirSync(cdn + '/' + id, { recursive: true })
      writeFileSync(cdn + '/' + id + '/' + manifest.version + '.tgz', data)
      list = withRelease(list, id, { version: manifest.version, app: '0.1.0', size: data.length, sha256: createHash('sha256').update(data).digest('hex'), content: (await contents(files + '/' + id)).digest, permissions: requiredPermissions(manifest), opens: opensOf(manifest) })
    }
    writeFileSync(cdn + '/index.json', JSON.stringify({ ...list, signature: sign(null, Buffer.from(JSON.stringify(list)), key).toString('base64') }))
    process.stdout.write(createPublicKey(key).export({ type: 'spki', format: 'pem' }))`, files, cdn, ...ids)
  return { publicKey, cdn, files }
}

/**
 * A server with that folder. `state` can be changed at any time: offline it drops every connection, also those that are
 * busy, and `speed` is what each connection gets in bytes per second.
 */
async function serve(cdn, { online = true, speed = 0 } = {}) {
  const asked = [], state = { online, speed }
  const server = createServer((req, res) => {
    const name = req.url.split('?')[0].slice(1)
    asked.push(name)
    if (!state.online) return req.socket.destroy()
    let data
    try { data = readFileSync(join(cdn, name)) } catch { return res.writeHead(404).end() }
    let at = Number(/^bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0)
    res.writeHead(at ? 206 : 200, { 'Content-Length': data.length - at, ...(at && { 'Content-Range': `bytes ${at}-${data.length - 1}/${data.length}` }) })
    const next = () => {
      if (!state.online) return req.socket.destroy()
      if (!state.speed || name.endsWith('.json')) return res.end(data.subarray(at))
      const part = data.subarray(at, at += Math.ceil(state.speed / 20))
      if (at >= data.length) return res.end(part)
      res.write(part)
      setTimeout(next, 50)
    }
    next()
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return { asked, state, origin: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }
}
const point = (publicKey, origin) => { process.env.BOHU_PLUGIN_CLOUD = JSON.stringify({ app: require('../package.json').version, publicKey, origin }) }

/** The profile of somebody who installed these and agreed to what they ask for. */
function install(tmp, profile, ids) {
  const { publicKey, cdn, files } = publish(join(tmp, 'own'), { ids }), cloud = join(profile, 'plugin-runtime/cloud'), { plugins } = JSON.parse(readFileSync(join(cdn, 'index.json'), 'utf8')), enabled = {}
  mkdirSync(cloud, { recursive: true })
  cpSync(join(cdn, 'index.json'), join(cloud, 'index.json'))
  for (const id of Object.keys(plugins)) {
    const [{ version, permissions }] = plugins[id]
    cpSync(join(files, id), join(cloud, id, version), { recursive: true })
    enabled['builtin:' + id] = { permissions, digest: '' }
  }
  writeFileSync(join(profile, 'plugins.json'), JSON.stringify({ version: 1, enabled, disabled: [], plain: [] }))
  writeFileSync(join(profile, 'plugins-more.json'), JSON.stringify({ version: 1, own: Object.keys(plugins) }))
  // Nobody is there: installed plugins need no server.
  point(publicKey, 'http://127.0.0.1:9/')
}
module.exports = { publish, serve, point, install }
