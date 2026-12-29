import type { Download } from '@core/updates'

const windowMs = 3000, everyMs = 300

/** Turns received bytes into what people read: how far, how much and how fast.
 * The speed covers the last few seconds, and falls to zero by itself when nothing arrives. */
export function downloadMeter(report: (state: Download) => void, now: () => number = Date.now) {
  let samples: { at: number; bytes: number }[] = [], total = 0, sent = -Infinity
  const tell = () => {
    const at = now(), received = samples.at(-1)?.bytes ?? 0
    while (samples.length > 2 && at - samples[1].at >= windowMs) samples.shift()
    const [first] = samples
    // Bytes kept from an earlier try were there before the first sample, so they never count as speed.
    const seconds = first ? (at - first.at) / 1000 : 0
    const speed = seconds >= .5 && at - samples.at(-1)!.at < windowMs ? Math.round((received - first.bytes) / seconds) : 0
    sent = at
    report({ progress: total ? Math.floor(100 * received / total) : 0, received, total, speed })
  }
  const timer = setInterval(() => { if (samples.length) tell() }, 1000)
  timer.unref?.()
  return {
    add(received: number, size: number) {
      total = size
      // Another source, or the same one from the start.
      if (samples.length && received < samples.at(-1)!.bytes) samples = []
      samples.push({ at: now(), bytes: received })
      if (now() - sent >= everyMs || received === size) tell()
    },
    stop() { clearInterval(timer) },
  }
}
