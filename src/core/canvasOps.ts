/** Who changed the canvas. An agent's id is its conversation, so two agents of one project are told apart. */
export interface CanvasActor { kind: 'user' | 'agent'; id: string; name: string }
/** One change that has happened. Paths are relative to the project, so the log moves along with it. */
export interface CanvasOp {
  seq: number
  at: number
  actor: CanvasActor
  /** Steps that were made together and are undone together. */
  batch: string
  type: 'layout' | 'note' | 'move' | 'group' | 'ungroup' | 'rename' | 'trash' | 'undo'
  /** What it was about: the items that changed place, or files with their new names. */
  paths: string[]
  text: string
}
/** Sent to windows as an agent works on the canvas: where its cursor is, and what it finished. */
export interface CanvasActivity {
  root: string
  actor: CanvasActor
  state: 'working' | 'done' | 'failed'
  /** Absolute paths of the items it is at. */
  paths: string[]
  text: string
  /** Files move before their places are saved. What is in between should not be shown. */
  files?: true
  /** Set when there is something to undo. */
  batch?: string
  /** This was taken back, here or somewhere else. */
  undone?: string
  /** The agent wants these to be seen, because the user asked to be shown something. */
  show?: string[]
}

/** What the main process asks an open window, which is the only place where the canvas is drawn. */
export type CanvasRequest =
  | { kind: 'state' }
  | { kind: 'folder'; path: string; measure?: boolean }
  /** Without a path: what the user is looking at. */
  | { kind: 'picture'; path?: string }
  /** The pictures of a folder side by side with their names, to tell what is on them. */
  | { kind: 'sheet'; path: string; from: number }
export interface CanvasState { viewing: string | null; selected: string[]; surface: 'canvas' | 'list' | 'preview' | 'browser' | 'hidden'; preview?: string }
export interface CanvasPicture {
  /** JPEG, base64. */
  data: string
  width: number; height: number
  /** What can be made out in the picture, with its place in pixels. */
  shown: { path: string; x: number; y: number; w: number; h: number }[]
  /** How many pictures the folder of a sheet has. */
  total?: number
}
