import { app, ipcMain } from 'electron'
import { join } from 'node:path'
import type { UsageReportsState } from '@core/usageReports'
import { bohu } from '../agents/bohuAccount'
import { countActivity } from './activity'
import { UsageReporter, type Batch, type Sent } from './reporter'

const EVERY = 60_000, FIRST = 15_000
const systems: Partial<Record<NodeJS.Platform, string>> = { darwin: 'mac', win32: 'windows' }

async function post(url: string, batch: Batch): Promise<Sent> {
  const { status } = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batch), signal: AbortSignal.timeout(15_000) })
  return status === 200 ? 'done' : status === 400 ? 'never' : 'again'
}

/** Only an installed client counts, so that developing and testing it does not. A test names a server of its own. */
export function startUsageReports(allowed: (event: Electron.IpcMainInvokeEvent) => unknown, version: string) {
  const test = process.env.BOHU_USAGE_URL, counting = !!test || app.isPackaged && !process.env.NODE_ENV_ELECTRON_VITE
  const reporter = counting ? new UsageReporter(join(app.getPath('userData'), 'usage-reports.json'),
    { version, os: systems[process.platform] ?? 'linux' }, batch => post(test || bohu.base() + '/device/reports', batch)) : undefined
  const state = (): UsageReportsState => reporter?.state ?? { available: false, on: false, told: true }
  const soon = () => void setTimeout(() => void reporter?.send(), test ? 200 : FIRST).unref()
  ipcMain.handle('usage-reports:state', event => { allowed(event); return state() })
  ipcMain.handle('usage-reports:told', event => { allowed(event); reporter?.tell(); soon() })
  ipcMain.handle('usage-reports:turn', (event, on: unknown) => { allowed(event); reporter?.turn(on === true); soon(); return state() })
  if (!reporter) return

  reporter.used()
  soon()
  setInterval(() => void reporter.send(), EVERY).unref()
  // Left open for days, it is used on the days someone comes back to it.
  app.on('browser-window-focus', () => reporter.used())
  app.on('child-process-gone', (_, details) => { if (!['clean-exit', 'killed'].includes(details.reason)) reporter.say('error', { area: 'crash', kind: 'process' }) })
  process.on('uncaughtExceptionMonitor', () => { reporter.say('error', { area: 'crash', kind: 'process' }); reporter.save() })
  app.on('quit', () => reporter.save())
  return {
    ...countActivity(reporter),
    say: reporter.say.bind(reporter) as UsageReporter['say'],
    /** The workbench window only. Pages in the built-in browser are not ours. */
    window(win: Electron.BrowserWindow) {
      win.webContents.on('render-process-gone', (_, details) => { if (!['clean-exit', 'killed'].includes(details.reason)) reporter.say('error', { area: 'crash', kind: 'page' }) })
      win.on('unresponsive', () => reporter.say('error', { area: 'window' }))
    },
  }
}
