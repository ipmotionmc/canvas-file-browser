import type { ProjectKind } from './plugins'
export type { ProjectKind }

/** A project in the list. It is a folder; `plugin` is there when a plugin shows it instead of the canvas. */
export interface ProjectItem {
  path: string
  /** The user opened it here. Others are only known from their conversations. */
  listed: boolean
  openedAt: number
  plugin?: string
  kind?: string
  file?: string
}
export const kindOf = (kinds: ProjectKind[], item?: Pick<ProjectItem, 'plugin' | 'kind'>) => item?.plugin ? kinds.find((k) => k.plugin === item.plugin && k.kind === item.kind) : undefined
