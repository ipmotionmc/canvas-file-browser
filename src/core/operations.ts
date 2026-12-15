/** Shared public entry. No Electron, provider SDK, DOM or network dependencies. */
export * from './replay/types'
export { createReplayState, nodePath } from './replay/state'
export { reduceOperation } from './replay/reducer'
export { canPreview, parseReplay, resourceBytes, verifyResources } from './replay/bundle'
export { originalTiming, presentationDuration, presentationAt, sourceAt, validateSegments, recommendPresentation } from './replay/timing'
export { ReplayTimeline } from './replay/timeline'
export { OperationRecorder } from './replay/recorder'
