import type { ProjectKind } from '@core/plugins'

export const kindKey = (kind: ProjectKind) => kind.plugin + '/' + kind.kind
/** What a new project can be, besides a folder with a canvas. */
export const newKinds = (kinds: ProjectKind[]) => kinds.filter((k) => k.create && k.suffix)
