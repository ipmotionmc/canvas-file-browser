// An isolated browser, a synthetic file source and the production CanvasEngine.
// No running workspace, network assets or user profile are required.
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const chrome = process.env.CHROME_PATH || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome')
const bundle = await build({
  entryPoints: ['scripts/canvas-scenario.mjs'], tsconfig: 'tsconfig.web.json', bundle: true, write: false,
  define: { IDLE: JSON.stringify(process.argv.includes('--idle')), STALLED: JSON.stringify(process.argv.includes('--stalled')) },
})
const result = Promise.withResolvers()
const server = createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    return res.end('<!doctype html><canvas style="width:1400px;height:900px"></canvas><script src="/scenario.js"></script>')
  }
  if (req.url === '/scenario.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' })
    return res.end(bundle.outputFiles[0].contents)
  }
  if (req.url === '/results' && req.method === 'POST' && req.headers.origin === 'http://127.0.0.1:' + req.socket.localPort) {
    let body = ''
    req.on('data', chunk => { if (body.length < 8192) body += chunk })
    req.on('end', () => { res.end(); result.resolve(body) })
    return
  }
  res.writeHead(404).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const profile = await mkdtemp(join(tmpdir(), 'canvas-bench-'))
const browser = spawn(chrome, [
  '--headless', '--no-first-run', '--disable-background-networking', '--user-data-dir=' + profile,
  '--window-size=1440,950', 'http://127.0.0.1:' + server.address().port + '/',
], { stdio: 'ignore' })
const closed = new Promise(resolve => browser.once('close', resolve))
const timeout = setTimeout(() => result.reject(Error('Canvas benchmark timed out')), 60000)
browser.once('error', result.reject)
browser.once('exit', () => result.reject(Error('Browser exited before reporting results')))
try {
  const data = JSON.parse(await result.promise)
  if (data.error) throw Error(data.error)
  console.table(data)
} finally {
  clearTimeout(timeout)
  server.close()
  server.closeAllConnections()
  browser.kill()
  await closed
  await rm(profile, { recursive: true, force: true, maxRetries: 5 })
}
