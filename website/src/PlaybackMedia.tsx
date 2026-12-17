import { useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { originalMediaUrl } from './config'

// Switch just this mounted element. Other decoders (including two stills
// from the same clip) must not restart when one request fails.
function useSource(url: string, onFailure?: () => void) {
  const original = originalMediaUrl(url)
  const [failedUrl, setFailedUrl] = useState<string>()
  const backup = original !== undefined && failedUrl === url
  const src = backup ? original : url
  const timer = useRef<number>(undefined)
  const latest = useRef(onFailure)
  useLayoutEffect(() => {
    latest.current = onFailure
  })
  function clear() {
    window.clearTimeout(timer.current)
    timer.current = undefined
  }
  function fail() {
    clear()
    if (original && !backup) setFailedUrl(url)
    else latest.current?.()
  }
  function wait() {
    if (!original || timer.current !== undefined || (backup && !latest.current)) return
    timer.current = window.setTimeout(fail, backup ? 12000 : 4000)
  }
  useLayoutEffect(() => clear, [src])
  return { src, wait, clear, fail, canSwitch: !!original && !backup }
}

export function PlaybackImage({
  ref,
  src,
  onFailure,
  onLoad,
  ...props
}: ComponentProps<'img'> & { src: string; onFailure?: () => void }) {
  const source = useSource(src, onFailure)
  const image = useRef<HTMLImageElement>(null)
  useImperativeHandle(ref, () => image.current!, [])
  useLayoutEffect(() => {
    const node = image.current!
    if (node.complete && node.naturalWidth) return
    if (props.loading !== 'lazy') return source.wait()
    if (!source.canSwitch) return
    // Offscreen rows haven't requested their images yet. Start the timeout
    // only when a reference becomes visible, without disabling lazy loading.
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      if (!node.complete && node.isConnected) source.wait()
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [source.src, props.loading])
  return (
    <img
      {...props}
      ref={image}
      src={source.src}
      onLoad={(e) => {
        source.clear()
        onLoad?.(e)
      }}
      onError={source.fail}
    />
  )
}

export function usePlaybackMedia(url: string, onFailure?: () => void) {
  const { src, wait, clear, fail } = useSource(url, onFailure)
  const position = useRef(0)
  useLayoutEffect(() => {
    position.current = 0
  }, [url])
  return {
    src,
    onError: fail,
    onLoadStart: wait,
    onSeeking: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      position.current = e.currentTarget.currentTime
      wait()
    },
    onWaiting: wait,
    onStalled: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const media = e.currentTarget
      if (media.seeking || (!media.paused && media.readyState < 3)) wait()
    },
    onSeeked: clear,
    onCanPlay: clear,
    onLoadedData: clear,
    onPlaying: clear,
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const media = e.currentTarget
      if (!media.seeking && media.readyState >= 2) position.current = media.currentTime
    },
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const media = e.currentTarget
      if (media.preload === 'metadata') clear()
      if (src !== url && position.current > 0) media.currentTime = position.current
    },
  }
}
