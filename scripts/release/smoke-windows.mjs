import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true')
  throw Error('Run the silent install only on a disposable Windows runner')
const { version } = JSON.parse(readFileSync('package.json'))
const base = mkdtempSync(join(tmpdir(), 'bohu-test-'))
const profile = join(base, 'profile')
const install = join(base, 'application')
execFileSync(join('dist', 'installers', 'Bohu-win-' + version + '-x64.exe'),
  ['/S', '/currentuser', '/D=' + install], { windowsVerbatimArguments: true, timeout: 120000 })
console.log('NSIS installation completed')
const child = spawn(join(install, 'Bohu.exe'),
  ['--user-data-dir=' + profile, '--remote-debugging-port=0', '--disable-gpu'], { stdio: 'inherit' })
const timeout = setTimeout(() => process.exit(1), 60000)
let passed = false
try {
  for (let n = 0; n < 90; n++) {
    await delay(500)
    if (child.exitCode !== null) throw Error('Application exited at startup')
    let port
    try { port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]) }
    catch { continue }
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
    const page = pages.find(item => item.type === 'page' && item.url.endsWith('/renderer/index.html'))
    if (!page) continue
    const ws = new WebSocket(page.webSocketDebuggerUrl)
    const ready = await new Promise((resolve, reject) => {
      ws.onerror = () => reject(Error('Could not inspect renderer'))
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate',
        params: { expression: '!!document.querySelector(".wb.welcome")' } }))
      ws.onmessage = ({ data }) => {
        const r = JSON.parse(data)
        if (r.id === 1) resolve(r.result?.result?.value)
      }
    })
    ws.close()
    if (ready) {
      passed = true
      console.log('Welcome screen rendered')
      break
    }
  }
  if (!passed) throw Error('Renderer did not start')
  if (child.exitCode !== null) throw Error('Application crashed')
} finally {
  clearTimeout(timeout)
  if (child.exitCode === null) execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'])
}
