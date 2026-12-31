import { may, type ComposedDraft } from '@core/plugins'
import { pathFrom } from '@core/seedSelection'
import { shotLinkSchema } from '@core/seed'
import { draftSeed } from '@core/storyboard'
import type { Entry } from '@core/types'
import { seedName } from '@core/seed'
import { referenceEntry } from '../agent/actions'
import { engine } from '../App'
import { directorySource, host } from '../sources/runtime'
import { dirOf, toast } from '../ui/ops'
import { settleComposer } from '../workbench/mediaNode'
import { useUi } from '../ui/store'
import { markDirty, usePlugins } from './store'
import { lend } from './UsePlugin'

/** What a page may ask the window to do. Nothing here submits a paid task or sends a message. */
export async function pageAction(entry: Entry, token: string, method: string, [value, kind]: any[]): Promise<unknown> {
  const resolve = async () => {
    const file = await window.desktop.plugins.resolve(token, value)
    if (!file) throw Error('找不到文件')
    return file
  }
  switch (method) {
    case 'ui.toast': return toast(value, { kind: kind ?? 'ok' })
    case 'ui.dirty': return markDirty(entry.path, value)
    case 'ui.copy': return host.copyText(value)
    case 'ui.reference': return void referenceEntry(entry, value)
    case 'ui.browse': {
      // An address can carry content out, so this is as much as using the network.
      const plugin = usePlugins.getState().list.find((p) => p.key === entry.plugin?.key)
      if (plugin && (may(plugin, 'network') || plugin.scope === 'builtin' && !plugin.denied.includes('network'))) return void await window.desktop.browser.run({ kind: 'open', url: value })
      throw Error('插件没有访问网络的权限')
    }
    case 'ui.open': return useUi.getState().open([await resolve()], 0, kind)
    case 'plugins.use': {
      const plugin = usePlugins.getState().list.find((p) => p.key === entry.plugin?.key)
      if (!plugin) throw Error('插件未启用')
      return lend(plugin, token, value, kind)
    }
    case 'ui.locate': {
      const file = await resolve(), active = engine
      if (!active) return
      await active.refresh([dirOf(file.path)])
      useUi.getState().set({ preview: null, mode: 'canvas' })
      const error = await active.reveal(file.path)
      if (error) throw Error(error)
      return
    }
    case 'ui.compose': return compose(entry, token, value)
  }
}

async function compose(entry: Entry, token: string, drafts: ComposedDraft[]) {
  const state = useUi.getState(), root = state.root
  if (!root) return
  if (!(await settleComposer())) throw Error('请先完成正在写的提示词')
  const dir = dirOf(entry.path)
  const plugin = usePlugins.getState().list.find((p) => p.key === entry.plugin?.key)
  if (drafts.length > 1 && !(plugin && may(plugin, 'project:write'))) throw Error('插件没有修改项目的权限')
  const names = (await directorySource.list(dir)).map(({ name }) => ({ name })), paths = new Map<string, string>()
  for (const ref of new Set(drafts.flatMap((d) => d.refs))) {
    const file = await window.desktop.plugins.resolve(token, ref).catch(() => null)
    if (!file) throw Error('找不到参考素材：' + ref.replace(/^project:/, ''))
    paths.set(ref, pathFrom(root.path, file.path))
  }
  const seeds = drafts.map(({ source, duration = 8, aspectRatio = '16:9', ...draft }) => {
    const seed = draftSeed({ ...draft, duration, aspectRatio }, paths, names)
    if (source !== undefined) seed.tableSource = shotLinkSchema.parse(source)
    names.push({ name: seedName(seed) })
    return seed
  })
  if (seeds.length === 1) return useUi.getState().set({ seedDraft: { dir, initial: seeds[0], tablePath: entry.path } })
  let last = '', saved = 0
  try { for (const seed of seeds) { last = await window.desktop.seeds.save(dir, seed); saved++ } }
  catch (error) { throw Error((saved ? '已保存 ' + saved + ' 份，其余未保存。' : '') + (error instanceof Error ? error.message : String(error))) }
  finally {
    useUi.getState().set({ refresh: useUi.getState().refresh + 1 })
    void engine?.refresh([dir])
  }
  toast('已保存 ' + saved + ' 个节点，还没有生成', { kind: 'ok', goto: last })
}
