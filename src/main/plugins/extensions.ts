import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { dataProblem, formatProblem, type DataFormat } from '@core/dataFormat'
import type { ExtensionState, PluginExtension, PluginManifest } from '@core/plugins'
import type { ActivePlugin } from './store'

type Point = NonNullable<PluginManifest['points']>[number]
type Addition = NonNullable<PluginManifest['extends']>[number]
/** An addition that is in order, with the plugin it comes from. */
export interface Found { plugin: ActivePlugin; addition: Addition; item: PluginExtension }

/** Signed by whoever publishes it: ours, or one from a list of its own. What a user wrote or copied is not. */
export const official = (plugin: Pick<ActivePlugin, 'scope' | 'id' | 'from'>) => plugin.scope === 'builtin' || plugin.scope === 'user' && plugin.from === 'offer:' + plugin.id

/**
 * What plugins add to each other. It is worked out from their manifests alone, each time somebody asks: nothing is
 * registered, so nothing can be left behind when a plugin is switched off, updated or removed.
 */
export class PluginExtensions {
  private schemas = new Map<string, Promise<DataFormat | null>>()
  constructor(private host: {
    /** Everything that runs, one for each id. */
    active(wanted?: (plugin: ActivePlugin) => boolean): ActivePlugin[]
    /** Every plugin that is there, also one that is off. */
    known(id: string): { name: string } | undefined
    /** What is installed is the same as its source now. */
    finished(plugin: ActivePlugin): boolean
    /** The copy its files are read from. */
    dir(plugin: ActivePlugin): Promise<string>
    /** Reading what a point expects went wrong. That is a mistake of the plugin with the point. */
    failed(plugin: ActivePlugin, text: string): void
  }) {}

  /** The format a point wants. The same files give the same answer, so it is read once for each version. */
  private schema(plugin: ActivePlugin, point: Point) {
    const file = point.data
    if (!file) return
    const id = plugin.digest + ' ' + file, known = this.schemas.get(id)
    if (known) return known
    const made = this.host.dir(plugin).then((dir) => fs.readFile(join(dir, file), 'utf8')).then((text) => {
      if (text.length > 64 * 1024) throw Error('超过 64 KB')
      const format = JSON.parse(text), problem = formatProblem(format)
      if (problem) throw Error(problem)
      return format as DataFormat
    }).catch((error) => { this.host.failed(plugin, '扩展点 ' + point.id + ' 的数据格式不能使用：' + (error as Error).message); return null })
    this.schemas.set(id, made)
    if (this.schemas.size > 100) this.schemas.delete(this.schemas.keys().next().value!)
    return made
  }
  private async fault(provider: ActivePlugin, point: Point, addition: Addition): Promise<Pick<ExtensionState, 'state' | 'problem'>> {
    if (addition.version !== point.version) return { state: 'version', problem: addition.version < point.version ? '是为旧版本写的，需要更新这个插件' : '需要更新「' + provider.manifest.name + '」' }
    if (addition.pages && !point.pages) return { state: 'invalid', problem: '这个扩展点不接受界面' }
    const format = await this.schema(provider, point), problem = format === null ? '「' + provider.manifest.name + '」写的数据格式不能使用' : format && dataProblem(format, addition.data ?? {})
    return problem ? { state: 'invalid', problem } : { state: 'on' }
  }

  /** What a page of `provider` finds at one of its points. Those that can be told apart from everybody else come first. */
  async list(provider: ActivePlugin, id: string): Promise<Found[]> {
    const point = provider.manifest.points?.find((p) => p.id === id), name = provider.id + '/' + id
    if (!point) throw Error('插件没有在 points 里写上 ' + id)
    const all = this.host.active().filter((p) => p.id !== provider.id).sort((a, b) => Number(official(b)) - Number(official(a)))
    const found = await Promise.all(all.flatMap((plugin) => (plugin.manifest.extends ?? []).filter((a) => a.point === name).map(async (addition): Promise<Found[]> => (await this.fault(provider, point, addition)).state !== 'on' ? [] : [{ plugin, addition, item: {
      key: [plugin.key, id, addition.id].join(' '), plugin: { id: plugin.id, name: plugin.manifest.name, version: plugin.manifest.version, official: official(plugin), ...(plugin.scope === 'dev' && !this.host.finished(plugin) && { dev: true as const }) },
      id: addition.id, version: addition.version, ...(addition.title && { title: addition.title }), data: addition.data ?? {}, pages: Object.keys(addition.pages ?? {}),
    } }])))
    return found.flat()
  }
  /** For the user: everything a plugin adds, and everything others add to it. */
  async about(plugin: { key: string; id: string; manifest?: PluginManifest }): Promise<ExtensionState[]> {
    // One that comes with a project must not take the place of an installed one.
    const active = this.host.active(), providers = this.host.active((p) => p.scope !== 'project' && !!p.manifest.points), one = async (from: { key: string; manifest?: PluginManifest }, addition: Addition): Promise<ExtensionState> => {
      const [id, at] = addition.point.split('/'), provider = providers.find((p) => p.id === id), point = provider?.manifest.points?.find((p) => p.id === at)
      return { plugin: from.key, name: from.manifest!.name, point: addition.point, id: addition.id, ...(addition.title && { title: addition.title }),
        to: { id, name: provider?.manifest.name ?? this.host.known(id)?.name ?? id, point: point?.title ?? at, ...(point?.gives && { gives: point.gives }) },
        ...(provider && point ? await this.fault(provider, point, addition) : provider || active.some((p) => p.id === id) ? { state: 'version' as const, problem: '需要更新「' + (this.host.known(id)?.name ?? id) + '」' } : { state: this.host.known(id) ? 'off' as const : 'missing' as const }) }
    }
    const own = (plugin.manifest?.extends ?? []).map((a) => one(plugin, a)), others = active.filter((p) => p.id !== plugin.id).flatMap((p) => (p.manifest.extends ?? []).filter((a) => a.point.startsWith(plugin.id + '/')).map((a) => one(p, a)))
    return Promise.all([...own, ...others])
  }
}
