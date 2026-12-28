// Command-line tools the app installs for people who do not have them, kept in its own folder.
export type RuntimeTool = 'codex' | 'ffmpeg'
export const RUNTIME_TOOLS: readonly RuntimeTool[] = ['codex', 'ffmpeg']

export interface RuntimeStatus {
  tool: RuntimeTool
  /** unsupported: no package for this system. */
  state: 'unsupported' | 'absent' | 'downloading' | 'unpacking' | 'installed' | 'failed'
  /** The version this app installs now, and the size of its download in bytes. */
  version?: string
  /** The newest version installed here; older than `version` while an upgrade is pending. */
  installed?: string
  size?: number
  /** 0–100 while downloading. */
  progress?: number
  error?: string
  /** Used instead of the person's own installation. */
  preferred?: boolean
  /** Where the person's own copy is, when they have one (FFmpeg). */
  system?: string
}
