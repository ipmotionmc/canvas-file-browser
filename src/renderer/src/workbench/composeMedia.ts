import type { Entry } from '@core/types'
import { canReference, canCompose, seedInputs, type OutputKind } from '@core/seedSelection'
import { engine } from '../App'
import { useUi } from '../ui/store'
import { dirOf } from '../ui/ops'
import { composeSeed } from './mediaNode'
import { assetRoot } from '../sources/runtime'

/** The first source owns the output directory. Never submit or reuse a locked seed here. */
export function composeMedia(kind: OutputKind, entries: Entry[]) {
  const { root, preview } = useUi.getState()
  if (!root || !(entries.length === 1 ? canReference(kind, entries[0]) : canCompose(kind, entries))) return
  const file = entries[0]
  void composeSeed({
    dir: dirOf(file.path),
    anchor: preview ? undefined : engine?.seedBeside(file.path),
    kind,
    inputs: seedInputs(assetRoot(root.path), entries),
  })
}
