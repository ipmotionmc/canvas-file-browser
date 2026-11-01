import type { ReplayState } from '../../../src/core/operations'
export const formatTime = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
export const basename = (path: string) => path.split('/').at(-1) ?? path
export const viewerFile = (state: ReplayState, id: string) => ({ nodeId: id, versionId: state.nodes[id].versionIds.at(-1)! })
export type Viewer = ReplayState['viewer']
