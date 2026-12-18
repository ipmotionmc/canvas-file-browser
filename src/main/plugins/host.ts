import { z } from 'zod'
import { installation } from './installation'
import { previewWorker } from './preview'
import type { BrowserWindow } from 'electron'
import { thumbnailRequest, managementSchema, pluginActionSchema, type PluginAction } from '@core/plugins'
import type { Entry } from '@core/types'
import { statEntry } from '../localSource'
import { approve, decorate, discover, folderCards, matchPlugin, type PackageFiles, type Registry } from './catalog'
import { checkedPath } from './access'
import { pluginRuntime } from './runtime'

type Display = Extract<PluginAction, { action: 'show' | 'hide' }>
type Running = ReturnType<ReturnType<typeof pluginRuntime>>
type Tab = { path: string; key: string; digest: string; running?: Running; display?: Display }

export class PluginHost {
  private readonly native = new Set<string>()
  isPaired?: (root: string, entry: Entry) => Promise<boolean>
  private registry?: { root: string; result: Promise<Registry> }
  private readonly sessions = new Set<() => void>()

  constructor(private data: string, private root: () => string | null, private examples: PackageFiles[] = []) {}

  reset() {
    this.registry = undefined
    this.native.clear()
    for (const close of this.sessions) close()
  }

  private scan(root: string, reload = false) {
    if (!reload && this.registry?.root === root) return this.registry.result
    const result = discover(root, this.data, this.examples)
    this.registry = { root, result }
    return result
  }

  async folders(root: string) {
    const registry = await this.scan(root).catch(() => null)
    const match = registry && folderCards(root, registry.active)
    return match ? async (entry: Entry) => this.native.has(entry.path) ? undefined : match(entry) : undefined
  }

  private async eligible(root: string, entry: Entry) {
    if (this.native.has(entry.path)) return false
    if (entry.kind === 'file' && ['image', 'video', 'audio'].includes(entry.fileType ?? ''))
      return !await this.isPaired?.(root, entry)
    return true
  }

  async files(root: string, entries: Entry[], direct = false) {
    // A damaged local approvals file must not prevent normal file browsing.
    const registry = await this.scan(root).catch(() => null)
    if (registry?.active.length) {
      const paired = new Set(entries.map(entry => entry.seed?.result).filter(Boolean))
      const files = entries.filter(e => e.kind === 'file' && !paired.has(e.name) && !this.native.has(e.path))
      await decorate(registry.active, files)
      if (direct) for (const entry of files) {
        if (entry.plugin && !await this.eligible(root, entry)) delete entry.plugin
      }
    }
    return entries
  }

  attach(win: BrowserWindow) {
    const shell = win.webContents
    const worker = previewWorker(win)
    const launch = pluginRuntime(win, this.data)
    let tab: Tab | undefined
    const close = () => {
      const previous = tab
      tab = undefined
      previous?.running?.close()
    }
    const reset = () => { worker.reset(); close() }
    this.sessions.add(reset)
    win.once('closed', () => { this.sessions.delete(reset); reset() })
    shell.on('render-process-gone', reset)
    shell.on('did-start-navigation', event => { if (event.isMainFrame && !event.isSameDocument) reset() })

    shell.ipc.handle('plugin:leave', async (event, raw: unknown) => {
      if (event.senderFrame !== shell.mainFrame) return false
      const path = z.string().max(4096).parse(raw)
      const active = tab
      if (active?.path !== path || !active.running) return true
      return await active.running.confirmClose() && tab === active
    })

    shell.ipc.handle('plugin:preview', async (event, raw: unknown) => {
      const root = this.root()
      if (!root || event.senderFrame !== shell.mainFrame) return null
      const { path, digest } = thumbnailRequest.parse(raw)
      const snapshot = this.scan(root)
      const registry = await snapshot
      const valid = () => this.root() === root && this.registry?.result === snapshot && !shell.isDestroyed()
      const entry = await statEntry(await checkedPath(root, path), false)
      if (!entry || !await this.eligible(root, entry)) return null
      const pkg = await matchPlugin(registry.active, entry)
      if (!pkg || pkg.digest !== digest || !pkg.manifest.thumbnail.provider || !valid()) return null
      return worker.request(root, path, pkg, valid)
    })

    shell.ipc.handle('plugin:manage', async (event, raw: unknown) => {
      if (event.senderFrame !== shell.mainFrame) throw Error('Invalid frame')
      const request = managementSchema.parse(raw)
      const { root } = request
      if (root !== this.root()) throw Error('Workspace changed')
      if (request.action === 'inspect') {
        const result = await discover(root, this.data, this.examples)
        if (root !== this.root()) throw Error('Workspace changed')
        return result.catalog
      }
      worker.reset()
      let registry = await this.scan(root, true)
      if (root !== this.root()) throw Error('Workspace changed')
      if (request.action === 'install' || request.action === 'export' || request.action === 'remove') {
        await installation(win, this.data, registry, request, () => this.root() === root && !win.isDestroyed())
        if (root !== this.root()) throw Error('Workspace changed')
        registry = await this.scan(root, true)
      }
      if (request.action === 'native') {
        if (tab && tab.path !== request.path) throw Error('Tab changed')
        await checkedPath(root, request.path)
        if (root !== this.root()) throw Error('Workspace changed')
        this.native.add(request.path)
        close()
      }
      if (request.action === 'resetViewers') this.native.clear()
      if (request.action === 'enable') {
        const item = registry.catalog.items.find(item => item.digest === request.digest)
        if (root !== this.root() || !item?.installation)
          throw Error('Package changed. Rescan before enabling.')
        await approve(this.data, request.digest, request.enabled, item.installation)
        registry = await this.scan(root, true)
      }
      if (root !== this.root()) throw Error('Workspace changed')
      if (tab && !registry.active.some(pkg => pkg.digest === tab?.digest)) close()
      return { ...registry.catalog, nativeCount: this.native.size }
    })

    shell.ipc.on('plugin:action', (event, raw: unknown) => {
      if (event.senderFrame !== shell.mainFrame) return
      const parsed = pluginActionSchema.safeParse(raw)
      if (!parsed.success) return
      const action = parsed.data
      if (action.action !== 'open') {
        if (!tab || tab.key !== action.key) return
        if (action.action === 'close') return close()
        tab.display = action
        tab.running?.display(action)
        return
      }
      worker.reset()
      close()
      const root = this.root()
      if (!root) return
      const next: Tab = { path: action.path, key: action.key, digest: action.digest }
      tab = next
      const current = () => tab === next && this.root() === root && !shell.isDestroyed()
      const fail = (reason = 'Cannot open this plugin for the selected path') => {
        if (!current()) return
        close()
        shell.send('plugin:error', next.key, reason)
      }
      const start = async () => {
        await checkedPath(root, action.path)
        const entry = await statEntry(action.path, false)
        if (!entry || !await this.eligible(root, entry)) return fail()
        const snapshot = this.scan(root)
        const registry = await snapshot
        const pkg = await matchPlugin(registry.active, entry)
        if (!current()) return
        if (!pkg || pkg.digest !== next.digest) return fail()
        if (this.registry?.result !== snapshot) {
          const latest = await this.scan(root)
          if ((await matchPlugin(latest.active, entry))?.digest !== next.digest || !current()) return fail()
        }
        next.running = launch(root, action.path, pkg, current, fail, dirty => {
          if (current()) shell.send('plugin:dirty', next.key, dirty)
        }, health => {
          if (current()) shell.send('plugin:health', { key: next.key, ...health })
        })
        if (next.display) next.running.display(next.display)
      }
      void start().catch(() => fail())
    })
  }
}
