/** How long logs stay on the computer, and how much room they may take. */
export const LOG_DAYS = 14
export const LOG_BYTES = 50 * 1024 * 1024

/** What the window noticed about itself in the last few seconds, without anything a person wrote. */
export interface SlowReport {
  /** Milliseconds: the longest time without an answer, all of them together, and the longest wait after a key or click. */
  longest: number
  busy: number
  input: number
  [detail: string]: unknown
}
export interface LogState { bytes: number; days: number }
