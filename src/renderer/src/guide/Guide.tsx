import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ExternalLink, LoaderCircle, Terminal, X } from 'lucide-react'
import type { Entry } from '@core/types'
import { engine } from '../App'
import { browserLogin, useBohu } from '../account/store'
import { useAgent } from '../agent/store'
import { useT } from '../preferences/i18n'
import { closeCanvasMenu } from '../ui/CanvasMenu'
import { contextMenu } from '../ui/ops'
import { useUi } from '../ui/store'
import { placeCard, type Box, type Side } from './place'
import { endGuide, isSample, useGuide } from './store'
import './guide.css'

interface Step {
  id: string
  /** What it is about, in the order to look for it. Without any the card stands in the middle. */
  target: string[]
  sides: Side[]
  title: string
  text: ReactNode
  picture?: ReactNode
  /** Brings up what the step shows, and puts it away. */
  show?: () => () => void
  /** Takes the place of the button that goes on. */
  action?: { label: ReactNode; run: () => void; busy?: boolean }
  later?: string
}

/** The blank canvas's own menu, opened where a right click would. Behind this layer it can be seen but not pressed. */
function showMenu(root: Entry) {
  const stage = document.getElementById('stage')?.getBoundingClientRect()
  if (stage) void contextMenu({ x: stage.left + Math.min(90, stage.width * .12), y: stage.top + Math.min(70, stage.height * .1), target: null, dir: root, isRoot: true })
  // Pressed on quickly, it may still be on its way.
  return () => { closeCanvasMenu(); setTimeout(closeCanvasMenu, 200) }
}

function useSteps(root: Entry, open: () => void): Step[] {
  const t = useT(), { status, waiting } = useBohu()
  const sample = isSample(root.path)
  const name = status?.signedIn ? status.user?.name ?? t('唐伯虎账号') : ''
  return [
    { id: 'project', target: ['.thread-project[data-current=true] .project-line', '#directory-bar'], sides: ['right', 'bottom'],
      title: t('一个文件夹，就是一个项目'),
      text: t('「{name}」是你电脑里的一个普通文件夹。打开别的文件夹，就换到另一个项目。每个项目的对话列在它下面。').replace('{name}', root.name) },
    { id: 'canvas', target: ['.canvas-surface'], sides: ['inside'],
      title: t('画布，就是这个文件夹'),
      text: t('文件夹里的图片、视频、表格和文档都摊开在这里。放大看细节，缩小看全局。在画布上新建、改名、删除，电脑里的文件也跟着变；只是挪动位置，不会动到文件。') },
    { id: 'menu', target: ['.canvas-menu', '.canvas-surface'], sides: ['right', 'left', 'bottom'],
      title: t('点右键，打开画布菜单'), show: () => showMenu(root),
      text: t('在空白处点右键，可以添加图片、视频和音频，新建文件，或者就在这里开始一段对话。在文件上点右键，是对这个文件的操作。双击空白处也能快速添加。') },
    { id: 'chat', target: ['.agent-composer'], sides: ['top', 'right'],
      title: t('想做什么，直接说'),
      text: <>{t('Agent 看得到这个项目里的文件，做好的东西直接存进来，出现在画布上。输入 / 选择技能，输入 @ 引用文件。')}{sample && <br />}{sample && t('上面是一段示例对话，可以看看一次创作怎么完成。')}</> },
    { id: 'model', target: ['.agent-run'], sides: ['top', 'right'],
      title: t('选择 Agent 和模型'),
      text: t('点这里在 Codex 和 Claude Code 之间选择，再选模型和思考强度。强度越高想得越细，也更慢、用量更多。对话开始后不能再换 Agent，新建会话就可以。') },
    { id: 'approval', target: ['.agent-approval'], sides: ['top', 'right'],
      title: t('需要你同意的事，会先问你'),
      picture: <div className="guide-request" aria-hidden>
        <small>{t('示例')}</small>
        <strong><Terminal />{t('Codex 想运行命令')}</strong>
        <code>ffmpeg -i 01.mp4 -i 02.mp4 …</code>
        <span><i>{t('拒绝')}</i><i data-main>{t('允许这一次')}</i></span>
      </div>,
      text: t('默认是「按需确认」：对话里出现这样的卡片，你点了允许才继续。信得过的任务，可以在这里改成自动批准。') },
    { id: 'login', target: ['.account-entry'], sides: ['right', 'top'],
      ...(status?.signedIn ? { title: t('已经登录'), text: t('现在用的是「{name}」的账号。点这里查看余额和获得记录。').replace('{name}', name) } : {
        title: t('登录唐伯虎账号'),
        text: <>{t('登录后，和模型对话用账号的 Token，生图、生视频用媒体积分。点下面的按钮会打开浏览器，在网页上登录并点「授权」，就会自动回到这里。')}<br />{t('电脑上已经有登录好的 Codex 或 Claude Code，不登录也能对话。')}</>,
        action: { busy: waiting, label: waiting ? <><LoaderCircle className="account-spin" />{t('等待授权…')}</> : <>{t('在浏览器中登录')}<ExternalLink /></>, run: () => void browserLogin() },
        later: t(sample ? '以后再说' : '先不登录，完成'),
      }) },
    ...(sample ? [{ id: 'own', target: ['.wb-sidebar .open-project', '#directory-bar'], sides: ['right', 'bottom'] as Side[],
      title: t('轮到你了'),
      text: t('这个示例可以随便改。想做自己的作品，点「打开项目」选一个文件夹，空的也行。'),
      action: { label: t('打开我的文件夹'), run: () => { endGuide(); open() } }, later: t('先看看示例') }] : []),
  ]
}

/** Shows a new person around the real workbench, one part at a time. */
export function Guide({ root, open }: { root: Entry; open: () => void }) {
  const at = useGuide(s => s.at)
  return at === null ? null : createPortal(<Tour at={at} root={root} open={open} />, document.body)
}

const visible = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find(e => {
  const box = e.getBoundingClientRect()
  return box.width > 4 && box.height > 4 && box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight
})

function Tour({ at, root, open }: { at: number; root: Entry; open: () => void }) {
  const t = useT(), steps = useSteps(root, open)
  const index = Math.min(at, steps.length - 1), step = steps[index], last = index === steps.length - 1
  const card = useRef<HTMLElement>(null)
  const [box, setBox] = useState<Box | null>(null), [spot, setSpot] = useState<ReturnType<typeof placeCard>>()
  const go = (to: number) => to >= steps.length ? endGuide() : useGuide.setState({ at: Math.max(0, to) })
  const keys = useRef({ go, index })
  keys.current = { go, index }
  const focus = () => card.current?.querySelector<HTMLElement>('.guide-next')?.focus({ preventScroll: true, focusVisible: false } as FocusOptions)

  // The parts it talks about have to be there.
  useEffect(() => {
    useUi.getState().set({ preview: null, mode: 'canvas', pathEditing: null, multiSelection: [] })
    if (useAgent.getState().view !== 'split') useAgent.getState().setView('split')
    engine?.overview()
  }, [])
  useEffect(() => {
    const away = step.show?.()
    // A menu takes the focus when it opens.
    const timer = setTimeout(focus, 60)
    return () => { clearTimeout(timer); away?.() }
  }, [step.id])

  // The workbench moves on its own: panes open, conversations load, the window changes its size.
  useLayoutEffect(() => {
    let previous = ''
    const look = () => {
      const target = step.target.map(visible).find(Boolean)?.getBoundingClientRect(), size = card.current?.getBoundingClientRect()
      const now = target && { left: target.left, top: target.top, width: target.width, height: target.height }
      const key = JSON.stringify([now, size?.width, size?.height, innerWidth, innerHeight])
      if (!size || key === previous) return
      previous = key
      setBox(now ?? null)
      setSpot(placeCard(now ?? null, { width: card.current!.offsetWidth, height: card.current!.offsetHeight }, { width: innerWidth, height: innerHeight }, step.sides))
    }
    look()
    const timer = setInterval(look, 120)
    window.addEventListener('resize', look)
    return () => { clearInterval(timer); window.removeEventListener('resize', look) }
  }, [step.id])

  // Nothing behind the layer may take a key while it is up, except a dialog the guide itself opened.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      event.stopImmediatePropagation()
      const { go, index } = keys.current
      if (event.key === 'Escape') { event.preventDefault(); endGuide() }
      else if (event.key === 'ArrowRight') { event.preventDefault(); go(index + 1) }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); go(index - 1) }
      else if (event.key === 'Tab') {
        event.preventDefault()
        const all = [...card.current!.querySelectorAll<HTMLElement>('button:enabled')], now = all.indexOf(document.activeElement as HTMLElement)
        all[(now + (event.shiftKey ? -1 : 1) + all.length) % all.length]?.focus()
      } else if (event.key !== 'Enter' && event.key !== ' ' || !card.current?.contains(document.activeElement)) event.preventDefault()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])

  const inside = spot?.side === 'inside', pad = inside ? -3 : 6
  return <div className="guide" onContextMenu={e => e.preventDefault()}>
    {box ? <div className="guide-spot" style={{ left: box.left - pad, top: box.top - pad, width: box.width + 2 * pad, height: box.height + 2 * pad }} /> : <div className="guide-shade" />}
    <section ref={card} className="guide-card" role="dialog" aria-modal="true" aria-labelledby="guide-title" aria-describedby="guide-text"
      style={spot ? { left: spot.left, top: spot.top } : { visibility: 'hidden' }} data-side={spot?.side ?? undefined}>
      <button className="guide-close" aria-label={t('跳过引导')} title={t('跳过引导')} onClick={endGuide}><X /></button>
      <h2 id="guide-title">{step.title}</h2>
      {step.picture}
      <p id="guide-text">{step.text}</p>
      <footer>
        <span className="guide-count" aria-label={t('第 {n} 步，共 {all} 步').replace('{n}', String(index + 1)).replace('{all}', String(steps.length))}>{index + 1} / {steps.length}</span>
        {index > 0 && <button className="guide-back" aria-label={t('上一步')} title={t('上一步')} onClick={() => go(index - 1)}><ArrowLeft /></button>}
        {step.later && <button onClick={() => go(index + 1)}>{step.later}</button>}
        {step.action
          ? <button className="guide-next" disabled={step.action.busy} onClick={step.action.run}>{step.action.label}</button>
          : <button className="guide-next" onClick={() => go(index + 1)}>{t(last ? '开始使用' : '下一步')}</button>}
      </footer>
    </section>
  </div>
}
