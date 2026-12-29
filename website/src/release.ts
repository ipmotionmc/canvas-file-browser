import { useEffect, useState } from 'react'
import { newer } from '@core/macRelease'
import mac from '../mac-release.json'
import windows from '../windows-release.json'

export interface Release { version: string; size: number; sha256: string; date?: string; notes?: string }
export type Platform = 'mac' | 'windows'
export const pinned: Record<Platform, Release> = { mac, windows }

/** The release a page offers: the one it was built with, or a newer one published since.
 * base is the site root relative to the page. */
export function useRelease(platform: Platform, base: string, onRelease?: (release: Release) => void) {
  const [release, set] = useState(pinned[platform])
  useEffect(() => {
    const controller = new AbortController()
    // Accept only newer version coordinates. Never navigate to a URL supplied by a manifest.
    fetch(base + platform + '-release.json', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) return
        const item = await response.json()
        // The same version may come back with its date and notes, but never as a different file.
        const same = item.version === pinned[platform].version
        if ((newer(item.version, pinned[platform].version) || (same && item.sha256 === pinned[platform].sha256)) &&
            Number.isSafeInteger(item.size) && item.size > 0 && /^[a-f0-9]{64}$/.test(item.sha256)) {
          set(item)
          onRelease?.(item)
        }
      }).catch(() => {})
    return () => controller.abort()
  }, [platform, base, onRelease])
  return release
}
