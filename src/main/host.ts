/** One window or browser tab. Electron and the local web server both provide it. */
export interface Caller {
  readonly id: string
  send(channel: string, ...args: unknown[]): void
  onClose(listener: () => void): void
}
/** Handlers are written once. The transport checks who is calling before any of them runs. */
export interface Registry {
  handle(channel: string, handler: (caller: Caller, ...args: any[]) => unknown): void
}
export type Broadcast = (channel: string, ...args: unknown[]) => void
