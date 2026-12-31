import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { giftStyle, type BohuGrant } from '@core/bohuAccount'
import { tokenText } from '@core/usage'
import { sizeText } from '@core/works'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { grantAmount } from './grantText'
import './account.css'

// A fixed sky of stars, so the card looks the same every time.
const STARS = Array.from({ length: 34 }, (_, i) => ({
  x: (i * 37 + 11) % 100, y: (i * 61 + 7) % 100, size: i % 7 === 0 ? 3 : i % 3 === 0 ? 2 : 1.4, delay: (i % 9) * 0.4, turn: (i * 47) % 180,
}))

/**
 * A gift arriving, as a sealed card: who it is from and their note, a ribbon and a seal to open.
 * Opened, it shows what is inside: the Token and the media credits, each gift and until when they last.
 */
export function GiftCelebration({ gifts, close, review }: { gifts: BohuGrant[]; close: () => void; review: () => void }) {
  const t = useT(), locale = usePreferences((s) => s.locale)
  const dialog = useRef<HTMLDialogElement>(null)
  const [opened, setOpened] = useState(false)
  const [opening, setOpening] = useState(false)
  // The seal turns once, then the card opens. Reduced motion opens it at once.
  const open = () => {
    if (opening) return
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduce'
    if (still) return setOpened(true)
    setOpening(true)
    setTimeout(() => setOpened(true), 620)
  }
  useEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal()
    d?.querySelector<HTMLButtonElement>('.gift-seal')?.focus()
  }, [])
  // Keep keyboard focus inside once the seal is gone, without the ring a click would not show.
  useEffect(() => { if (opened) dialog.current?.querySelector<HTMLButtonElement>('.gift-take')?.focus({ focusVisible: false } as FocusOptions) }, [opened])
  const sum = (unit: BohuGrant['unit']) => gifts.reduce((n, g) => n + (g.unit === unit ? Math.max(0, g.amount) : 0), 0)
  const tokens = sum('token'), media = sum('media'), space = sum('space')
  const expiring = gifts.flatMap((g) => g.expiresAt ? [g.expiresAt] : []).sort((a, b) => a - b)[0]
  const day = (ms: number) => new Date(ms).toLocaleDateString(locale)
  const single = gifts.length === 1 ? gifts[0] : undefined
  const title = single ? single.title : t('你收到 {n} 份礼物').replace('{n}', String(gifts.length))
  const note = single?.note ?? t('祝创作顺利')
  const host = document.querySelector('.wb') ?? document.body
  return createPortal(
    <dialog className="gift-pop" ref={dialog} aria-labelledby="gift-title" data-opened={opened || undefined} data-style={giftStyle(gifts)}
      onCancel={(e) => { e.preventDefault(); close() }} onKeyDown={(e) => e.stopPropagation()}>
      <div className="gift-card">
        <div className="gift-sky" aria-hidden>
          {STARS.map((s, i) => <i key={i} style={{ left: s.x + '%', top: s.y + '%', width: s.size, height: s.size, animationDelay: s.delay + 's', ['--r' as string]: s.turn }} />)}
        </div>
        <header className="gift-head">
          <p className="gift-from">{t('唐伯虎送你的礼物')}</p>
          <h2 id="gift-title">{title}</h2>
          <p className="gift-note">{note}</p>
        </header>

        <div className="gift-ribbon" aria-hidden />
        {!opened && <button className="gift-seal" data-turning={opening || undefined} onClick={open} aria-label={t('拆开礼物')}>
          <span className="gift-seal-star" aria-hidden /><span className="gift-seal-face">{t('开')}</span>
        </button>}

        {opened && <div className="gift-inside" role="status">
          {tokens > 0 && <strong className="gift-amount">{tokenText(tokens, locale)}<small>Token</small></strong>}
          {media > 0 && (tokens > 0
            ? <p className="gift-extra">+ {media.toLocaleString(locale)} {t('媒体积分')}</p>
            : <strong className="gift-amount">{media.toLocaleString(locale)}<small>{t('媒体积分')}</small></strong>)}
          {space > 0 && (tokens > 0 || media > 0
            ? <p className="gift-extra">+ {sizeText(space * (1 << 20))} {t('云盘空间')}</p>
            : <strong className="gift-amount">{sizeText(space * (1 << 20))}<small>{t('云盘空间')}</small></strong>)}
          {(tokens > 0 || media > 0 || space > 0) && <p className="gift-use">
            {[tokens > 0 && t('和 Agent 对话用 Token'), media > 0 && t('生图、生视频用媒体积分'), space > 0 && t('分享作品用云盘空间')].filter(Boolean).join(' · ')}
          </p>}
          {!single && <ul className="gift-list">
            {gifts.map((g) => <li key={g.id}><span>{g.title}</span><b>{grantAmount(g, locale, t)}</b></li>)}
          </ul>}
          {expiring && <p className="gift-expiry">{(single ? t('有效期至 {date}，记得用完') : t('最早 {date} 到期，记得用完')).replace('{date}', day(expiring))}</p>}
          <div className="gift-actions">
            <button className="gift-take" onClick={close}>{t('收下礼物')}</button>
            <button className="gift-review" onClick={review}>{t('查看获得记录')}</button>
          </div>
        </div>}
      </div>
      <button className="gift-close" onClick={close} aria-label={t('关闭')}><X /></button>
    </dialog>,
    host,
  )
}
