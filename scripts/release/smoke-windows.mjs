import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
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

// The update as the installed app starts it. The person sees the installer's own progress until the app is back.
const installer = join('dist', 'installers', 'Bohu-win-' + version + '-x64.exe')
const powershell = code => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', code + '; exit 0'], { encoding: 'utf8' }).trim()
const running = () => powershell('@(Get-Process Bohu -ErrorAction SilentlyContinue).Count') !== '0'
for (let n = 0; n < 30 && running(); n++) await delay(500)
if (running()) throw Error('The application is still open')
mkdirSync(join('dist', 'smoke'), { recursive: true })
async function update(args, wanted) {
  const setup = spawn(installer, args, { stdio: 'ignore' })
  const ended = new Promise(resolve => setup.once('exit', resolve))
  let title = '', shown = false, code
  void ended.then(value => { code = value })
  const began = Date.now()
  while (code === undefined) {
    if (Date.now() - began > 180000) { setup.kill(); throw Error('The update did not finish: a page is waiting for an answer') }
    const window = powershell(`$p = Get-Process -Id ${setup.pid} -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { 'window ' + $p.MainWindowTitle }`)
    if (window && !shown) {
      shown = true; title = window
      powershell(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${join(process.cwd(), 'dist', 'smoke', 'update.png')}')`)
    }
    await delay(150)
  }
  console.log('Update', args.join(' '), 'exit', code, 'after', Date.now() - began, 'ms', title || 'without a window')
  if (code !== 0) throw Error('The update failed')
  if (shown !== wanted) throw Error(wanted ? 'The update showed no progress window' : 'A silent update showed a window')
  if (!existsSync(join(install, 'Bohu.exe'))) throw Error('The update went somewhere else')
}
await update(['--updated', '/S', '--force-run'], true)
for (let n = 0; n < 60 && !running(); n++) await delay(500)
if (!running()) throw Error('The application did not open again')
console.log('The application opened again')
execFileSync('taskkill', ['/im', 'Bohu.exe', '/t', '/f'])
await delay(1500)
await update(['--updated', '/S'], false)
if (running()) throw Error('A silent update must not open the application')
