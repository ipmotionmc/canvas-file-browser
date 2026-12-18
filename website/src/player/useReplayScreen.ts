import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Controller } from './useReplayController'
import { phoneSession, phoneViewport, turnPhoneViewport } from '../PhoneViewport'

type LockableOrientation = ScreenOrientation & {
  lock?: (direction: 'landscape') => Promise<void>
}

// In-page landscape works independently of the optional native lock. The
// outer page tracks the real orientation, so a physical turn never doubles it.
export function useReplayScreen({ player, setNotice, entered }: Controller) {
  const [fullscreen, setFullscreen] = useState(false)
  // Set the default once per viewing. Resizing or leaving fullscreen must
  // never undo a viewer's choice, and initial layout needs no privileged API.
  const [wide, setWide] = useState(phoneSession?.autoLandscape ?? false)
  const owner = phoneViewport?.ownerDocument ?? document
  const locking = useRef(false)
  const owned = useRef<LockableOrientation | null>(null)
  useLayoutEffect(() => {
    if (entered && wide) return turnPhoneViewport()
  }, [entered, wide])
  useEffect(() => {
    function release() {
      const orientation = owned.current
      owned.current = null
      try {
        orientation?.unlock()
      } catch {
        // Some browsers release the lock themselves when leaving fullscreen.
      }
    }
    function sync() {
      const active = !!player.current && owner.fullscreenElement === (phoneViewport ?? player.current)
      setFullscreen(active)
      if (!active) release()
    }
    owner.addEventListener('fullscreenchange', sync)
    return () => {
      owner.removeEventListener('fullscreenchange', sync)
      release()
    }
  }, [owner, player])

  async function toggle() {
    const root = phoneViewport ?? player.current
    try {
      if (owner.fullscreenElement) await owner.exitFullscreen()
      else if (root?.requestFullscreen) await root.requestFullscreen()
      else setNotice('当前浏览器不支持全屏')
    } catch {
      setNotice('当前浏览器无法切换全屏')
    }
  }

  async function landscape() {
    const root = phoneViewport ?? player.current
    if (wide) {
      setWide(false)
      if (owner.fullscreenElement === root) await toggle()
      return
    }
    if (!root || locking.current) return
    if (phoneViewport) setWide(true)
    const orientation = owner.defaultView?.screen.orientation as LockableOrientation | undefined
    if (!orientation?.lock || !owner.fullscreenEnabled || !root.requestFullscreen) {
      if (!phoneViewport) setNotice('横过设备可同时查看对话和画布')
      return
    }
    locking.current = true
    try {
      if (owner.fullscreenElement !== root) await root.requestFullscreen()
      if (owner.fullscreenElement !== root || !root.isConnected) return
      owned.current = orientation
      await orientation.lock('landscape')
    } catch {
      owned.current = null
      if (!phoneViewport && root.isConnected) setNotice('横过设备可同时查看对话和画布')
    } finally {
      locking.current = false
    }
  }
  return {
    fullscreen,
    toggle,
    landscape,
    wide,
    phone: !!phoneViewport,
    canFullscreen: owner.fullscreenEnabled,
  }
}
