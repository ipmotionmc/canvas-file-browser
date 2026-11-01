import type { Rect, ReplayState } from '../../../src/core/operations'

/** Child coordinates stay local to their directory; camera targets use world space. */
export function worldRect(state: ReplayState, nodeId: string): Rect {
  const node = state.nodes[nodeId]
  let { x, y } = node.rect, parentId = node.parentId
  while (parentId && parentId !== state.rootId) {
    const parent = state.nodes[parentId]
    x += parent.rect.x; y += parent.rect.y; parentId = parent.parentId
  }
  return { ...node.rect, x, y }
}
