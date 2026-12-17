import type { DirectoryLayout } from '../directoryLayout'
/** Canvas OP v1: observations and presentation state. There is deliberately no executor. */
export interface Rect { x: number; y: number; width: number; height: number }
export interface ReplayNode {
  id: string; parentId: string | null; name: string; kind: 'directory' | 'file'
  rect: Rect; versionIds: string[]; deleted?: boolean
  /** A directory scan supplied a placeholder rect, pending an actual canvas layout. */
  autoLayout?: true
}
// An indexed file with unavailable bytes is never a downloadable empty file.
export interface UnavailableFile { size: number; reason: 'size' | 'format' | 'budget' | 'unreadable' }
export interface FileVersion { unavailable?: UnavailableFile; id: string; nodeId: string; resourceId: string; sequence: number; at: number; path: string }
export interface ReplayMessage { id: string; sessionId: string; role: 'user' | 'assistant'; text: string; revision: number; complete: boolean; references: string[]; referenceVersions?: Record<string, string>; createdSequence?: number }
export interface ReplayTool { id: string; sessionId: string; title: string; detail: string; status: 'running' | 'completed' | 'failed'; references: string[]; referenceVersions?: Record<string, string>; createdSequence?: number }
export interface ReplaySession { id: string; provider: string; title: string; status: 'idle' | 'running' | 'completed' | 'failed'; activity: string }
export interface ReplayCamera { x: number; y: number; zoom: number }
export interface ReplayState {
  generations?: Record<string, import('./generation').GenerationFact>
  sequence: number; at: number; rootId: string; nodes: Record<string, ReplayNode>; versions: Record<string, FileVersion>
  sessions: Record<string, ReplaySession>; messages: ReplayMessage[]; tools: ReplayTool[]
  camera: ReplayCamera; selectedId: string | null; viewer: { nodeId: string; versionId: string } | null
  /** Exact native layout documents, including scale, frame origins and virtual groups. */
  canvasLayouts?: Record<string, DirectoryLayout>
}
export type FileChange =
  | { type: 'directory.created'; id: string; parentId: string; name: string; rect: Rect }
  | { type: 'file.written'; id: string; parentId: string; name: string; initialRect?: Rect; expectedVersionId: string | null; versionId: string; resourceId: string; unavailable?: UnavailableFile }
  | { type: 'node.moved'; id: string; parentId: string; name: string; expectedParentId: string; expectedName: string }
  | { type: 'node.removed'; id: string }
export interface OperationData {
  'generation.updated': import('./generation').GenerationFact
  'session.started': { session: ReplaySession }
  'session.status.changed': { sessionId: string; status: ReplaySession['status']; activity: string }
  'message.created': { id: string; sessionId: string; role: ReplayMessage['role']; text: string; references: string[]; referenceVersions?: Record<string, string> }
  'message.text.appended': { id: string; expectedRevision: number; text: string }
  'message.text.replaced': { id: string; expectedRevision: number; text: string }
  'message.completed': { id: string; expectedRevision: number }
  'tool.updated': { tool: ReplayTool }
  'fs.committed': { transactionId: string; changes: FileChange[] }
  'layout.changed': { changes: { nodeId: string; rect: Rect }[] }
  'canvas.layouts.changed': { layouts: Record<string, DirectoryLayout> }
  'canvas.camera.changed': ReplayCamera
  'canvas.selection.changed': { nodeId: string | null }
  'viewer.opened': { nodeId: string; versionId: string }
  'viewer.closed': Record<string, never>
  'chapter.marked': { title: string }
}
export type OperationType = keyof OperationData
export interface OperationActor { kind: 'user' | 'agent' | 'system' | 'external'; id: string }
export type Operation<K extends OperationType = OperationType> = K extends OperationType ? {
  id: string; sequence: number; at: number; type: K; actor: OperationActor
  context?: { sessionId?: string; turnId?: string; commandId?: string; causedBy?: string }
  data: OperationData[K]
} : never
export interface ReplayResource { id: string; sha256: string; mime: string; size: number; encoding: 'utf8' | 'base64' | 'external'; data: string }
/** Source milliseconds and presentation milliseconds are separate timelines. */
export interface TimeSegment {
  id: string
  from: number
  to: number
  duration: number
  label: string
  kind: 'action' | 'wait' | 'hold'
  /** Editorial close-up of an already observed asset. Never a viewer.opened OP. */
  previewVersionId?: string
  /** Explicit opt-in. Never treat document bytes as an image or video URL. */
  previewDocument?: true
  /** In point in the source video, in milliseconds. */
  previewOffset?: number
}
export interface ReplayBundle {
  format: 'canvas-replay'; version: 1; id: string; title: string; description: string
  sourceDuration: number; initial: ReplayState; operations: Operation[]; resources: Record<string, ReplayResource>
  presentation: { segments: TimeSegment[]; featuredNodeIds?: string[] }
}
