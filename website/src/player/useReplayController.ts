import type { ReplayMedia } from '../replayMedia'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ReplayTimeline,
  presentationDuration,
  sourceAt,
  presentationAt,
  type ReplayBundle,
  type ReplayCamera,
  type ReplayState,
  type TimeSegment,
} from '@core/operations'
import { ResourceUrls, bundleFilename } from '../resources'
import type { StartMode } from '../App'
import { viewerFile, type Viewer } from './format'
import { embedded, playbackBase } from '../config'
import { typingCheckpoint } from './typewriter'
import { withConversationPacing } from './conversationPacing'
import { fileArrivals, openingSequence } from './arrivals'
import { markers, originalTiming, sequenceAt, previewWindows } from './playback'
import { finalScreening, warmShot } from './shotMotion'

export const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
// A hosted guide can switch to the same-origin copy after a slow first load.
const guideWaitLimit = playbackBase === import.meta.env.BASE_URL ? 3000 : 8000
export type Panel = 'current-files' | 'events' | 'chapters' | 'files' | 'generations' | 'embed' | 'pacing'
export type Controller = ReturnType<typeof useReplayController>
export type Inspection = {
  state: ReplayState
  viewer: NonNullable<Viewer>
  frameMs?: number
  nodeIds?: string[]
  label?: string
}

export function useReplayController(
  bundle: ReplayBundle,
  start: StartMode,
  media?: ReplayMedia,
  chapterImages?: Record<string, string>
) {
  const timeline = useMemo(() => new ReplayTimeline(bundle), [bundle])
  const finalState = useMemo(() => timeline.atSequence(bundle.operations.length), [timeline, bundle])
  const finalFiles = useMemo(() => {
    const live = Object.values(finalState.nodes).filter((n) => n.kind === 'file' && !n.deleted)
    const featured = bundle.presentation.featuredNodeIds ?? []
    return [...featured.map((id) => finalState.nodes[id]), ...live.filter((n) => !featured.includes(n.id))]
  }, [finalState, bundle])
  const film =
    start === 'film' &&
    finalFiles.find((n) =>
      bundle.resources[finalState.versions[n.versionIds.at(-1)!].resourceId]?.mime.startsWith('video/')
    )
  const urls = useMemo(() => new ResourceUrls(bundle.resources, media), [bundle, media])
  useEffect(() => () => urls.dispose(), [urls])
  // Only authored segments belong in the editor and the exported bundle.
  // Short tool holds and typing intervals are derived from these on load.
  const recommended = bundle.presentation.segments
  const [{ edit, paced }, setPacing] = useState(() => ({
    edit: recommended,
    paced: withConversationPacing(bundle.operations, recommended),
  }))
  const [original, setOriginal] = useState(false)
  const segments = useMemo(
    () => (original ? originalTiming(bundle.sourceDuration) : paced),
    [original, paced, bundle]
  )
  const duration = presentationDuration(segments)
  const previews = useMemo(() => previewWindows(segments), [segments])
  const finale = useMemo(
    () => finalScreening(bundle, finalState, previews, duration),
    [bundle, finalState, previews, duration]
  )
  const [finished, setFinished] = useState(false)
  const [time, setTime] = useState(() => {
    if (film) return duration
    if (typeof start === 'object' && start.resumeAt > 0 && start.resumeAt < duration) return start.resumeAt
    return 0
  })
  const preview = previews.find((w) => w.start <= time && time < w.end)
  const upcoming = !preview ? warmShot(previews, time) : undefined
  const [playing, setPlaying] = useState(start === 'play' || typeof start === 'object')
  const [speed, updateSpeed] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('replay.speed'))
      if (!embedded && playbackRates.includes(saved)) return saved
    } catch {
      /* Storage can be disabled in embedded contexts. */
    }
    return 1
  })
  function setSpeed(rate: number) {
    if (!playbackRates.includes(rate)) return
    updateSpeed(rate)
    if (!embedded)
      try {
        localStorage.setItem('replay.speed', String(rate))
      } catch {
        /* Session only. */
      }
  }
  const [entered, setEntered] = useState(!embedded || start !== 'ready')
  const [manualViewer, setManualViewer] = useState<Viewer | undefined>(() =>
    film ? viewerFile(finalState, film.id) : undefined
  )
  const [manualCamera, setManualCamera] = useState<ReplayCamera | null>(null)
  const [panel, setPanel] = useState<Panel | null>(null)
  const resumeAfterPanel = useRef(false)
  const [inspection, setInspection] = useState<Inspection>()
  const [notice, setNotice] = useState('')
  const [typingFrom, setTypingFrom] = useState(() =>
    typingCheckpoint(
      time,
      time > 0
        ? timeline.atSequence(sequenceAt(bundle.operations, sourceAt(segments, time))).messages
        : bundle.initial.messages
    )
  )
  const player = useRef<HTMLElement>(null)
  const previewMedia = useRef<HTMLMediaElement | null>(null)
  const previewImage = useRef<HTMLImageElement | null>(null)
  const previewPending = useRef<((time: number) => boolean) | null>(null)
  const [seekId, setSeekId] = useState(0)
  const timeRef = useRef(time)
  timeRef.current = time
  const sourceTime = sourceAt(segments, time)
  const base = useMemo(() => openingSequence(bundle), [bundle])
  const sequence = Math.max(original ? 0 : base, sequenceAt(bundle.operations, sourceTime))
  const arrivals = useMemo(() => fileArrivals(bundle, segments), [bundle, segments])
  const accents =
    playing && !original && manualViewer === undefined ? arrivals(time, sequence, typingFrom.time) : undefined
  const state = useMemo(() => timeline.atSequence(sequence), [timeline, sequence])
  const previewStart = useMemo(() => {
    if (!state.viewer) return 0
    const open = bundle.operations.findLast((op) => op.sequence <= sequence && op.type === 'viewer.opened')
    return open ? presentationAt(segments, open.at) : 0
  }, [bundle, segments, sequence, state.viewer])
  const viewer = manualViewer === undefined ? state.viewer : manualViewer
  const camera = manualCamera ?? state.camera
  const chapters = useMemo(() => markers(bundle.operations, segments, edit), [bundle, segments, edit])
  const chapter = chapters.findLast((c) => c.time <= time)

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let waited = 0
    const tick = (now: number) => {
      // With streamed media the decoder, not the network wait, determines how
      // much of a shot the viewer has seen. Never skip a cut on a slow seek.
      const media = previewMedia.current
      let next = Math.min(duration, timeRef.current + Math.max(0, now - last) * speed)
      // A guide can need two precise frames. Give its mounted decoders a
      // bounded wait without delaying the film or trapping a broken player.
      if (preview?.guidance && waited < guideWaitLimit && previewPending.current?.(timeRef.current)) {
        waited += Math.max(0, now - last)
        next = timeRef.current
      } else if (preview && previewImage.current && !previewImage.current.complete) {
        next = timeRef.current
      } else if (
        preview &&
        media &&
        !media.error &&
        timeRef.current >= preview.start &&
        timeRef.current < preview.end
      ) {
        if (media.ended) next = preview.end
        else if (media.seeking || media.readyState < 2) next = timeRef.current
        else if (!media.paused) {
          const decoded = preview.start + media.currentTime * 1000 - preview.offset
          next = Math.min(preview.end, Math.max(timeRef.current, decoded))
        }
      }
      last = now
      timeRef.current = next
      setTime(next)
      if (next >= duration) {
        setPlaying(false)
        if (preview && preview === finale && media && !media.error) setFinished(true)
      } else frame = requestAnimationFrame(tick)
    }
    let frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, duration, speed, preview, seekId, finale])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 4200)
    return () => clearTimeout(timer)
  }, [notice])
  function follow() {
    setInspection(undefined)
    setManualViewer(undefined)
    setManualCamera(null)
  }
  function pause() {
    setPlaying(false)
  }
  function seek(next: number, continuePlaying = playing) {
    const at = Math.max(0, Math.min(duration, next))
    setFinished(false)
    setSeekId((id) => id + 1)
    setPlaying(continuePlaying && at < duration)
    setEntered(true)
    follow()
    const sequence = sequenceAt(bundle.operations, sourceAt(segments, at))
    setTypingFrom(typingCheckpoint(at, timeline.atSequence(sequence).messages))
    timeRef.current = at
    setTime(at)
  }
  function play() {
    if (playing) {
      setPlaying(false)
      return
    }
    if (timeRef.current >= duration) seek(0)
    follow()
    setEntered(true)
    setPlaying(true)
  }
  function changeTiming(mode: 'original' | 'edited', next?: { edit: TimeSegment[]; paced: TimeSegment[] }) {
    const at = mode === 'original' ? sourceTime : presentationAt(next?.paced ?? paced, sourceTime)
    setPlaying(false)
    setFinished(false)
    setOriginal(mode === 'original')
    if (next) setPacing(next)
    setTypingFrom(typingCheckpoint(at, state.messages))
    setTime(at)
    setPanel(null)
    follow()
  }
  const inspect = useCallback((next: Viewer) => {
    setPlaying(false)
    setManualViewer(next)
  }, [])
  function cameraAction(next: ReplayCamera) {
    setPlaying(false)
    setManualCamera(next)
  }
  function openPanel(next: Panel) {
    resumeAfterPanel.current = playing
    setPlaying(false)
    setPanel(next)
  }
  function closeChapters(at?: number) {
    setPanel(null)
    if (at !== undefined) seek(at, resumeAfterPanel.current)
    else if (resumeAfterPanel.current) setPlaying(true)
  }
  // File inspection is a detour. Keep the timeline, chat, camera and decoder
  // mounted at the original time even when browsing a different snapshot.
  const browseFile = useCallback(
    (view: Inspection) => {
      if (!panel) resumeAfterPanel.current = playing
      setPlaying(false)
      setInspection(view)
      setPanel(null)
    },
    [panel, playing]
  )
  function closeFiles() {
    setInspection(undefined)
    setPanel(null)
    if (resumeAfterPanel.current) setPlaying(true)
  }
  const exporting = useRef(false)
  async function download() {
    setPlaying(false)
    if (exporting.current) return
    if (Object.values(bundle.resources).some((r) => r.encoding === 'external')) {
      exporting.current = true
      try {
        if (!media) throw Error('未连接回放素材库')
        setNotice('正在导出回放清单与素材…')
        const done = await media.save({ ...bundle, presentation: { ...bundle.presentation, segments: edit } })
        setNotice(done ? '已导出完整回放文件夹' : '')
      } catch (error) {
        setNotice(error instanceof DOMException && error.name === 'AbortError' ? '' : String(error))
      } finally {
        exporting.current = false
      }
      return
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ ...bundle, presentation: { ...bundle.presentation, segments: edit } })], {
        type: 'application/json',
      })
    )
    const a = document.createElement('a')
    a.href = url
    a.download = bundleFilename(bundle.id)
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('已导出含演示节奏、文件版本和素材的回放包')
  }

  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        panel ||
        inspection ||
        target.closest(
          'input,textarea,select,summary,video,audio,dialog,.cm-editor,.ui-select[aria-expanded=true]'
        )
      )
        return
      if (e.key === 'Escape' && viewer) {
        inspect(null)
        return
      }
      if (e.code === 'Space' && !target.closest('button,a')) {
        e.preventDefault()
        play()
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        seek(timeRef.current + (e.key === 'ArrowRight' ? 2000 : -2000))
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  })

  // Keep the host channel subscribed to current state, without resending ready
  // every frame or retaining an outdated presentation after a pacing change.
  const handleCommand = useRef((_: MessageEvent) => {})
  handleCommand.current = (event) => {
    if (
      event.source !== window.parent ||
      event.origin !== location.origin ||
      event.data?.channel !== 'canvas-replay/v1'
    )
      return
    if (event.data.action === 'pause') {
      resumeAfterPanel.current = false
      setPlaying(false)
    }
    if (event.data.action === 'play' && !playing && !panel && !inspection) play()
    if (event.data.action === 'seek' && Number.isFinite(event.data.time)) seek(event.data.time, false)
  }
  useEffect(() => {
    if (!embedded) return
    const receive = (event: MessageEvent) => handleCommand.current(event)
    window.addEventListener('message', receive)
    if (parent !== window)
      parent.postMessage({ channel: 'canvas-replay/v1', event: 'ready' }, location.origin)
    return () => window.removeEventListener('message', receive)
  }, [])

  return {
    bundle,
    timeline,
    finalFiles,
    finalState,
    urls,
    edit,
    recommended,
    original,
    changeTiming,
    time,
    playing,
    speed,
    setSpeed,
    sourceTime,
    segments,
    duration,
    chapter,
    chapters,
    chapterImages,
    typingFrom,
    entered,
    player,
    state,
    preview,
    previews,
    upcoming,
    finale,
    finished,
    dismissFinish: () => setFinished(false),
    previewMedia,
    previewImage,
    previewPending,
    previewStart,
    viewer,
    camera,
    accents,
    manualCamera,
    manualViewer,
    notice,
    setNotice,
    panel,
    setPanel,
    openPanel,
    closeChapters,
    seek,
    seekId,
    pause,
    play,
    inspect,
    cameraAction,
    inspection,
    browseFile,
    closeFiles,
    download,
  }
}
