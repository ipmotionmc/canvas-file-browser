import { useEffect, useState, type CSSProperties } from 'react'
import { Captions, Globe, Puzzle, Scissors, Table2 } from 'lucide-react'
import type { LookKind, PluginInfo } from '@core/plugins'
import { usePlugins } from './store'
import './look.css'

/** Our plugins are drawn with the application's own icons. Only for ones that are surely ours: anybody can take a name. */
export const shipped: Record<string, { icon: typeof Puzzle; tint: string }> = {
  cut: { icon: Scissors, tint: '#d07a2c' }, table: { icon: Table2, tint: '#1f8f76' }, subtitles: { icon: Captions, tint: '#7d77e4' }, webpage: { icon: Globe, tint: '#3f86c9' },
}
export const tintOf = (plugin?: PluginInfo) => ({ '--tint': plugin?.manifest?.look?.color ?? (plugin?.scope === 'builtin' && shipped[plugin.id]?.tint || 'var(--ui-accent)') }) as CSSProperties

/** tinted: a drawing in currentColor. It takes the colour of the plugin instead of bringing its own. */
type Picture = { url: string; tinted: boolean } | null
const known = new Map<string, Promise<Picture>>()
async function load(plugin: PluginInfo, kind: LookKind): Promise<Picture> {
  const path = plugin.manifest?.look?.[kind], bytes = path && await window.desktop.plugins.look(plugin.key, kind)
  if (!path || !bytes) return null
  const svg = /\.svg$/i.test(path)
  return { url: URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], svg ? { type: 'image/svg+xml' } : {})), tinted: svg && kind === 'icon' && new TextDecoder().decode(bytes).includes('currentColor') }
}
/** Its files may have changed. Pictures on screen stay until the new ones are there. */
export function forgetLooks(keys: string[]) {
  for (const id of [...known.keys()]) if (keys.some((key) => id.endsWith(' ' + key))) {
    void known.get(id)!.then((old) => old && setTimeout(() => URL.revokeObjectURL(old.url), 5000), () => {})
    known.delete(id)
  }
}
export function useLook(plugin: PluginInfo | undefined, kind: LookKind) {
  const [picture, show] = useState<Picture>(null), wanted = plugin?.manifest?.look?.[kind]
  useEffect(() => {
    if (!plugin || !wanted) return show(null)
    let live = true
    const id = kind + ' ' + plugin.key
    if (!known.has(id)) known.set(id, load(plugin, kind).catch(() => null))
    void known.get(id)!.then((next) => { if (live) show(next) })
    return () => { live = false }
    // The list is read again after every change, so a new entry asks again.
  }, [plugin, wanted, kind])
  return picture
}

export function PluginIcon({ plugin, style }: { plugin?: PluginInfo; style?: CSSProperties }) {
  const own = useLook(plugin, 'icon')
  if (own) return own.tinted ? <i className="plugin-glyph" aria-hidden style={{ ...style, '--glyph': `url("${own.url}")` } as CSSProperties} /> : <img className="plugin-glyph" src={own.url} alt="" draggable={false} />
  const Mark = plugin?.scope === 'builtin' && shipped[plugin.id]?.icon || Puzzle
  return <Mark aria-hidden style={style} />
}
/** Beside a file name, where only the key is known. */
export function EntryPluginIcon({ id }: { id: string }) {
  const plugin = usePlugins((s) => s.list.find((p) => p.key === id))
  return <PluginIcon plugin={plugin} style={{ ...tintOf(plugin), color: 'color-mix(in srgb,var(--tint) 82%,var(--ui-ink))' }} />
}
