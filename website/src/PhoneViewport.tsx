import { useState, type ComponentProps, type ReactNode } from 'react'
import type { Experience } from './player/ReplayExperience'
import { embedded } from './config'

type Session = {
  props: ComponentProps<typeof Experience>
  autoLandscape: boolean
  ready: boolean
}

// Only a frame mounted by our own player can receive a session. This keeps the
// checked bundle in memory and never serializes it into a URL or postMessage.
type PlayerFrame = HTMLIFrameElement & { replaySession?: Session }
const frame = window.frameElement as PlayerFrame | null
export const phoneSession = frame?.replaySession
export const phoneViewport = phoneSession ? frame?.parentElement : null
if (phoneSession) phoneSession.ready = true

// Use the outer viewport, not the already-rotated frame. With browser bars
// visible, a short phone may need a small scale to fit the two-column layout.
export function turnPhoneViewport() {
  const box = phoneViewport
  if (!box || !frame) return
  const fit = () => {
    const w = box.clientWidth
    const h = box.clientHeight
    if (!w || !h) return
    const long = Math.max(w, h)
    const scale = Math.min(1, long / 520)
    const rotation = h > w ? 'rotate(90deg)' : ''
    frame.style.width = long / scale + 'px'
    frame.style.height = Math.min(w, h) / scale + 'px'
    frame.style.transform = `translate(-50%, -50%) ${rotation} scale(${scale})`
  }
  const observer = new ResizeObserver(fit)
  observer.observe(box)
  fit()
  return () => {
    observer.disconnect()
    frame.style.width = ''
    frame.style.height = ''
    frame.style.transform = ''
  }
}

// Check the host before rotating anything. A narrow desktop window still has
// the manual layout switch, but only a touch device starts in landscape.
export function isPhoneScreen() {
  const touch = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches
  return touch && Math.min(innerWidth, innerHeight) <= 760 && Math.min(screen.width, screen.height) <= 760
}

function needsViewport() {
  return (
    !embedded &&
    !phoneSession &&
    /^https?:$/.test(location.protocol) &&
    (matchMedia('(max-width: 760px)').matches || isPhoneScreen())
  )
}

// Mount once, before playback. The browser maps input, selections, dialogs and
// popovers into this viewport's coordinates, including when it's turned 90°.
export function PhoneViewport({
  player,
  children,
}: {
  player: ComponentProps<typeof Experience>
  children: ReactNode
}) {
  const [session, setSession] = useState<Session | null>(() =>
    needsViewport() ? { props: player, autoLandscape: isPhoneScreen(), ready: false } : null
  )
  if (!session) return children
  return (
    <div className="phone-viewport">
      <iframe
        title="创作回放"
        src="?view=player"
        allow="autoplay; fullscreen; web-share"
        ref={(node: PlayerFrame | null) => {
          if (node) node.replaySession = session
        }}
        onLoad={() => {
          // A host can forbid framing. Keep the normal player usable there.
          if (!session.ready) setSession(null)
        }}
        onError={() => setSession(null)}
      />
    </div>
  )
}
