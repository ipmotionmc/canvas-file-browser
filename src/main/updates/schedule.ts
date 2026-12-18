import { CHECK_INTERVAL_MINUTES } from '@core/updates'

// The scheduler belongs to the app, never to a settings view or window.
export function startChecks(check: () => void) {
  setTimeout(() => {
    check()
    setInterval(check, CHECK_INTERVAL_MINUTES * 60_000).unref()
  }, 5000).unref()
}
