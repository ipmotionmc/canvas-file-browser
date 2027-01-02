import { onlyAdds } from '@core/plugins'
import type { Entry } from '@core/types'
import { phone } from '../sources/runtime'
import { usePlugins } from '../plugins/store'

/** The open project is the source of something for another plugin. What matters then is how that works, not its files. */
export function useWritten(root?: Entry | null) {
  const plugin = usePlugins((s) => root && !phone ? s.list.find((p) => p.scope === 'dev' && p.source === root.path && onlyAdds(p.manifest)) : undefined)
  return { plugin, code: usePlugins((s) => !!root && s.code === root.path) }
}
