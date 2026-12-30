import { app, ipcMain, powerMonitor, screen, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { cpus, freemem, homedir, release, totalmem, uptime } from 'node:os'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { format } from 'node:util'
import { LOG_DAYS, type LogState, type SlowReport } from '@core/diagnostics'
import { logActivity } from './activity'
import { LogStore, type Level } from './logStore'
import { redactor } from './redact'
import { zip } from './zip'

const CHECK = 10_000, SAMPLE = 5 * 60_000, CLEAN = 6 * 3600_000, SLOW = 500
const mb = (bytes: number) => Math.round(bytes / 1024 / 1024)
const seconds = () => Math.round(process.uptime())

/** Writes down what helps to find a fault on someone else's computer. It stays there until the person sends it. */
export function startDiagnostics(allowed: (event: Electron.IpcMainInvokeEvent) => unknown) {
  const redact = redactor(homedir()), log = new LogStore(join(app.getPath('userData'), 'logs'), { redact })

  // Everything the main process already warns about, which an installed application shows to nobody.
  for (const level of ['warn', 'error'] as const) {
    const print = console[level]
    console[level] = (...args: unknown[]) => {
      print(...args)
      const text = format(...args), area = /^\[([\w-]+)\]\s*/.exec(text)
      log.write(level, area?.[1] ?? 'main', area ? text.slice(area[0].length) : text)
    }
  }
  process.on('uncaughtExceptionMonitor', error => { log.write('error', 'main', 'uncaught ' + (error?.stack ?? error)); log.flushSync() })
  process.on('unhandledRejection', reason => console.error('Unhandled rejection', reason))

  const computer = () => ({ version: app.getVersion(), packaged: app.isPackaged, electron: process.versions.electron, os: process.platform + ' ' + release(), arch: process.arch,
    cpu: cpus()[0]?.model.trim(), cores: cpus().length, memoryMB: mb(totalmem()) })
  /** CPU is a share of one core since the last time this was asked. */
  const load = () => ({ freeMB: mb(freemem()), up: seconds(),
    processes: app.getAppMetrics().map(p => `${p.name ?? p.type} ${p.cpu.percentCPUUsage.toFixed(0)}% ${mb(p.memory.workingSetSize * 1024)}MB`) })
  log.write('info', 'app', 'start', computer())
  // Known once the first window has drawn. Software drawing explains a lot on its own.
  setTimeout(() => log.write('info', 'app', 'graphics', app.getGPUFeatureStatus()), 30_000).unref()

  // The main process passes on every key and click, so the whole window stands still while it is busy.
  const delay = monitorEventLoopDelay({ resolution: 50 })
  delay.enable()
  const check = setInterval(() => {
    const longest = Math.round(delay.max / 1e6)
    delay.reset()
    if (longest >= SLOW) log.write('warn', 'slow', 'main process', { longest, ...load() })
  }, CHECK)
  const sample = setInterval(() => log.write('info', 'load', 'sample', load()), SAMPLE)
  const cleaning = setInterval(() => void log.clean(), CLEAN)
  for (const timer of [check, sample, cleaning]) timer.unref()
  void log.clean()
  // Time asleep is not time spent.
  powerMonitor.on('suspend', () => log.write('info', 'app', 'computer sleeps'))
  powerMonitor.on('resume', () => { delay.reset(); log.write('info', 'app', 'computer wakes') })

  app.on('render-process-gone', (_, page, details) => log.write('error', 'crash', 'page ' + details.reason, { code: details.exitCode, window: page.getType(), ...load() }))
  app.on('child-process-gone', (_, details) => { if (details.reason !== 'clean-exit') log.write('error', 'crash', details.type + ' ' + details.reason, { code: details.exitCode, name: details.name }) })
  app.on('quit', () => { log.write('info', 'app', 'quit', { up: seconds() }); log.flushSync() })

  ipcMain.handle('logs:slow', (event, report: SlowReport) => {
    allowed(event)
    if (report && typeof report === 'object') log.write('warn', 'slow', 'window', { ...report, ...load() })
  })
  ipcMain.handle('logs:state', async (event): Promise<LogState> => {
    allowed(event)
    await log.flush()
    return { bytes: (await log.files()).reduce((n, file) => n + file.bytes, 0), days: LOG_DAYS }
  })
  ipcMain.handle('logs:open', async event => {
    allowed(event)
    await log.flush()
    await fs.mkdir(log.directory, { recursive: true })
    return shell.openPath(log.directory)
  })
  ipcMain.handle('logs:export', async (event, words: unknown) => {
    allowed(event)
    log.write('info', 'app', 'export', load())
    await log.flush()
    const now = new Date(), stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), '-', now.getHours(), now.getMinutes(), now.getSeconds()].map(n => String(n).padStart(2, '0')).join('').replace('0-', '-')
    const about = { time: now.toString(), ...computer(), ...load(), computerUpHours: Math.round(uptime() / 360) / 10, locale: app.getLocale(),
      screens: screen.getAllDisplays().map(d => `${d.size.width}x${d.size.height} @${d.scaleFactor} ${d.displayFrequency}Hz`), graphics: app.getGPUFeatureStatus() }
    const files = await Promise.all((await log.files()).map(async ({ name, path }) => ({ name: 'logs/' + name, data: await fs.readFile(path) })))
    const said = typeof words === 'string' ? words.trim().slice(0, 5000) : ''
    const name = `bohu-diagnostics-${app.getVersion()}-${stamp}.zip`, path = join(app.getPath('downloads'), name)
    await fs.writeFile(path, zip([
      ...(said ? [{ name: 'problem.txt', data: Buffer.from(said) }] : []),
      { name: 'computer.json', data: Buffer.from(redact(JSON.stringify(about, null, 2))) }, ...files,
    ], now))
    shell.showItemInFolder(path)
    return name
  })

  return {
    ...logActivity(log),
    /** Watches the workbench window. Other pages, such as the built-in browser's, are not ours to write down. */
    window(win: Electron.BrowserWindow) {
      let since = 0
      win.on('unresponsive', () => { since = Date.now(); log.write('error', 'slow', 'window does not answer', load()) })
      win.on('responsive', () => { log.write('warn', 'slow', 'window answers again', { after: Date.now() - since }) })
      win.webContents.on('console-message', ({ level, message, lineNumber, sourceId }) => {
        const as: Level | undefined = level === 'error' ? 'error' : level === 'warning' ? 'warn' : undefined
        if (as) log.write(as, 'window', message, { at: sourceId.split(/[\\/]/).at(-1) + ':' + lineNumber })
      })
    },
  }
}
