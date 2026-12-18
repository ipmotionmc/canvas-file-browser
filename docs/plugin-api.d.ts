// Reference these declarations from your plugin's type checker. The host
// supplies bohu in view.html and supplies input to window.run in script roles.
type ProjectRecord = Record<string, unknown>
interface ProjectSnapshot { value: ProjectRecord; revision: string }
interface PluginChild { name: string; kind: 'file' | 'dir' }
interface PluginPage { items: PluginChild[]; next: string | null; revision: string }
interface PluginJob { signal?: AbortSignal; progress?: (fraction: number) => void }
interface ThumbnailInput {
  name: string
  size: number
  bytes: Uint8Array
  text: string
  truncated: boolean
}
interface PluginArtwork {
  title?: string
  color?: string
  lines?: string[]
  bars?: number[]
  pixels?: Uint8ClampedArray
}
interface BohuView {
  info(): Promise<{ name: string; marker: string | null }>
  text(path?: string): Promise<string>
  asset(path?: string): string
  table(): Promise<{ headers: string[]; rows: string[][]; warning?: string }>
  list(path?: string): Promise<PluginChild[]>
  page(path?: string, cursor?: string): Promise<PluginPage>
  pages(path?: string): AsyncGenerator<PluginChild[], void>
  marker(): Promise<ProjectRecord>
  snapshot(): Promise<ProjectSnapshot>
  save(value: ProjectRecord, revision?: string): Promise<string>
  checkpoint(value: ProjectRecord, revision: string): Promise<void>
  restore(): Promise<ProjectSnapshot | null>
  discard(): Promise<void>
  observe(path: string, listener: (available: boolean) => void): () => void
  onVisibility(listener: (visible: boolean) => void): () => void
  run(input: unknown, options?: PluginJob): Promise<unknown>
}
declare const bohu: BohuView
interface Window {
  readonly bohu: BohuView
  readonly bohuZod: typeof import('zod').z
  run?: (input: unknown, job: PluginJob) => unknown | Promise<unknown>
}
