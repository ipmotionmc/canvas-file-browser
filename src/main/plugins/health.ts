// Sampling is a circuit breaker, not an operating-system allocation quota.
export function healthCheck() {
  let memorySamples = 0, busySeconds = 0
  let previous: { time: number; cpu: number } | undefined
  return (now: number, kib: number, cumulative?: number) => {
    memorySamples = kib > 768 * 1024 ? memorySamples + 1 : 0
    if (memorySamples >= 2) return 'Plugin exceeded its memory budget'
    if (cumulative !== undefined) {
      if (previous) {
        const seconds = (now - previous.time) / 1000
        const elapsed = cumulative - previous.cpu
        busySeconds = elapsed > seconds * 0.98 ? busySeconds + seconds : 0
      }
      previous = { time: now, cpu: cumulative }
    }
    if (busySeconds >= 30) return 'Plugin exceeded its sustained CPU budget'
  }
}
