// Command-line tools the app installs for people who do not have them, kept in its own folder.
export type RuntimeTool = 'codex'
export const RUNTIME_TOOLS: readonly RuntimeTool[] = ['codex']

export interface RuntimeStatus {
  tool: RuntimeTool
  /** unsupported: no package for this system. */
  state: 'unsupported' | 'absent' | 'downloading' | 'unpacking' | 'installed' | 'failed'
  /** The version this app installs, and the size of its download in bytes. */
  version?: string
  size?: number
  /** 0–100 while downloading. */
  progress?: number
  error?: string
  /** Used instead of the person's own installation. */
  preferred?: boolean
}
