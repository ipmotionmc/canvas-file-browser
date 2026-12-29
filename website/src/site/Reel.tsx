import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Clapperboard, Download, Play } from 'lucide-react'
import { Board } from './Board'
import { FILM, steps, type Rect } from './film'
import { useRelease } from '../release'

interface Camera { x: number; y: number; scale: number }
interface Hold { from: number; to: number; a: Camera; b: Camera; veil: number }

/** The camera that shows a rectangle of the canvas inside a region of the screen. */
export function frame(view: Rect, region: Rect, most = 1.1): Camera {
  const scale = Math.min(region.w / view.w, region.h / view.h, most)
  return {
    scale,
    x: region.x + region.w / 2 - (view.x + view.w / 2) * scale,
    y: region.y + region.h / 2 - (view.y + view.h / 2) * scale,
  }
}
/** Between two cameras: zoom evenly, and move along the canvas as the zoom changes. */
export function between(a: Camera, b: Camera, t: number, w: number, h: number): Camera {
  const scale = a.scale * Math.pow(b.scale / a.scale, t)
  const center = (c: Camera) => [(w / 2 - c.x) / c.scale, (h / 2 - c.y) / c.scale]
  const [ax, ay] = center(a), [bx, by] = center(b)
  return { scale, x: w / 2 - (ax + (bx - ax) * t) * scale, y: h / 2 - (ay + (by - ay) * t) * scale }
}
const smooth = (t: number) => t * t * (3 - 2 * t)

/** The page is one canvas. Scrolling moves the camera along a real project, from its script to its film. */
export function Reel({ watch, replay }: { watch?: () => void; replay?: () => void }) {
  const root = useRef<HTMLElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const hero = useRef<HTMLDivElement>(null)
  const zoom = useRef<HTMLSpanElement>(null)
  const drag = useRef({ x: 0, y: 0 })
  const paint = useRef(() => {})
  const [active, setActive] = useState(0)
  const mac = useRelease('mac', './')

  useEffect(() => {
    const section = root.current!, box = stage.current!, board = world.current!, opening = hero.current!
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    const words = [opening, ...section.querySelectorAll<HTMLElement>('.reel-words')]
    let holds: Hold[] = [], last = scrollY, queued = 0, width = 0, height = 0
    function measure() {
      // Opening the player removes the page before this effect is cleaned up.
      if (!box.isConnected) return
      width = box.clientWidth
      height = box.clientHeight
      const phone = width <= 720
      const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header')) || 72
      const gutter = Math.max(20, width * 0.05)
      const blocks = [...section.querySelectorAll<HTMLElement>('.reel-step')]
      // The opening view fills what the headline leaves free, and runs off the right edge.
      const heroBottom = opening.offsetTop + opening.offsetHeight
      const free = Math.max(220, height - heroBottom)
      const scale = Math.min(0.78, Math.max(0.3, (free - 40) / 760))
      const first: Camera = { scale, x: gutter, y: heroBottom + Math.max(24, (free - 740 * scale) / 2) }
      const region: Rect = phone
        ? { x: 12, y: top + 34, w: width - 24, h: height * 0.57 - top - 34 }
        : { x: width * 0.4, y: top + 30, w: width * 0.57, h: height - top - 90 }
      const origin = section.offsetTop
      holds = [{ from: 0, to: 0, a: first, b: first, veil: 0 }, ...steps.map((step, i) => {
        const block = blocks[i], start = block.offsetTop + origin
        const a = frame((phone && step.phone) || step.view, region)
        const end = (phone && step.phoneTo) || step.to
        return { from: start, to: start + block.offsetHeight - height, a, b: end ? frame(end, region) : a, veil: 1 }
      })]
      draw()
    }
    function draw() {
      queued = 0
      const y = scrollY
      // Dragging is a look around; scrolling on returns to the story.
      const keep = Math.max(0, 1 - Math.abs(y - last) / 260)
      drag.current.x *= keep
      drag.current.y *= keep
      last = y
      let i = holds.length - 1
      while (i > 0 && y < holds[i].from) i--
      const hold = holds[i], next = holds[i + 1]
      let camera: Camera, veil = hold.veil, current = i
      if (y <= hold.to || !next) {
        const t = hold.to > hold.from ? Math.min(1, Math.max(0, (y - hold.from) / (hold.to - hold.from))) : 0
        camera = between(hold.a, hold.b, still.matches ? Math.round(t) : t, width, height)
      } else {
        const t = (y - hold.to) / (next.from - hold.to)
        camera = still.matches ? (t < 0.5 ? hold.b : next.a) : between(hold.b, next.a, smooth(t), width, height)
        veil = hold.veil + (next.veil - hold.veil) * Math.min(1, t * 1.6)
        if (t > 0.5) current = i + 1
      }
      board.style.transform = `translate(${camera.x + drag.current.x}px, ${camera.y + drag.current.y}px) scale(${camera.scale})`
      box.style.setProperty('--veil', veil.toFixed(3))
      // Words leave before the files they scroll past get behind them. Beside the canvas only the headline does.
      words.forEach((element, n) => {
        const gone = y - holds[n].to, fades = n === 0 || width <= 720
        element.style.opacity = fades && gone > 0 ? String(Math.max(0, 1 - gone / (height * (n ? 0.13 : 0.34)))) : ''
      })
      // The dots of the canvas move with it, as in the app.
      const gap = 44 * camera.scale * (camera.scale < 0.5 ? 2 : 1)
      box.style.setProperty('--gap', gap + 'px')
      box.style.setProperty('--dots', `${camera.x + drag.current.x}px ${camera.y + drag.current.y}px`)
      if (zoom.current) zoom.current.textContent = Math.round(camera.scale * 100) + '%'
      setActive(current)
    }
    const queue = () => { queued ||= requestAnimationFrame(draw) }
    paint.current = queue
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    observer.observe(opening)
    addEventListener('scroll', queue, { passive: true })
    return () => {
      observer.disconnect()
      removeEventListener('scroll', queue)
      cancelAnimationFrame(queued)
    }
  }, [])

  // Only the clips of the step on screen play.
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const id = steps[active - 1]?.id
    for (const video of world.current!.querySelectorAll('video')) {
      if (video.dataset.step === id) void video.play().catch(() => {})
      else video.pause()
    }
  }, [active])

  function look(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || event.button) return
    const box = event.currentTarget, start = { x: event.clientX - drag.current.x, y: event.clientY - drag.current.y }
    box.setPointerCapture(event.pointerId)
    box.dataset.grab = ''
    const move = (e: globalThis.PointerEvent) => {
      drag.current = { x: e.clientX - start.x, y: e.clientY - start.y }
      paint.current()
    }
    const stop = () => {
      delete box.dataset.grab
      box.removeEventListener('pointermove', move)
      box.removeEventListener('pointerup', stop)
      box.removeEventListener('pointercancel', stop)
    }
    box.addEventListener('pointermove', move)
    box.addEventListener('pointerup', stop)
    box.addEventListener('pointercancel', stop)
  }

  return (
    <section className="reel" ref={root} aria-label={'从剧本到成片：' + FILM}>
      <div className="reel-stage" ref={stage} data-active={steps[active - 1]?.id ?? 'hero'} onPointerDown={look}>
        <div className="reel-world" ref={world} aria-hidden="true"><Board /></div>
        <div className="reel-hud" aria-hidden="true">
          <span>{FILM}{active > 0 && ' / ' + steps[active - 1].folder}</span>
          <span ref={zoom} />
        </div>
      </div>
      <div className="reel-text">
        <div className="reel-open">
          <div className="reel-hero" ref={hero}>
            <h1><span>把文件夹摊开，</span><span>就是一张画布</span></h1>
            <div>
              <p>唐伯虎是一款桌面客户端。打开一个本地文件夹，脚本、分镜、图片和视频都铺在同一张无限画布上。你在旁边和 Codex 或 Claude Code 对话，它们做出来的东西直接落进画布。</p>
              <a className="cta" href="./download/"><Download size={18} />下载唐伯虎</a>
              <small>{mac.version} 内测版，支持 Apple 芯片 Mac 和 Windows x64</small>
            </div>
          </div>
        </div>
        {steps.map((step) => (
          <div className="reel-step" key={step.id} data-pan={step.to ? '' : undefined}>
            <div className="reel-pin">
              <div className="reel-words">
                <span className="reel-turn">{step.turn}</span>
                <blockquote>「{step.quote}」</blockquote>
                <h2>{step.title}</h2>
                <p>{step.text}</p>
                {step.id === 'film' && (watch || replay) && (
                  <div className="reel-actions">
                    {watch && <button className="cta small" onClick={watch}><Clapperboard size={16} />观看成片</button>}
                    {replay && <button className="cta small line" onClick={replay}><Play size={15} fill="currentColor" />回放全过程</button>}
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
