import { useEffect, useState } from 'react'
import { Check, Share2 } from 'lucide-react'
import { brandedTitle } from '@core/brand'
import { Dialog } from './Dialog'
import type { ReplayCase } from './cases'

export function ShareLink({ item }: { item: ReplayCase }) {
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState('')
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2200)
    return () => clearTimeout(timer)
  }, [copied])
  async function share() {
    // Never forward the viewer's URL parameters, e.g. a sign-in token.
    const url = new URL(location.pathname, location.origin)
    url.searchParams.set('case', item.id)
    if (navigator.share) {
      try {
        await navigator.share({ title: brandedTitle(item.name), url: url.href })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url.href)
      setCopied(true)
    } catch {
      setManual(url.href)
    }
  }
  const label = copied ? '已复制链接' : '分享作品'
  return (
    <>
      <button className="share-link" onClick={share} title={label} aria-label={label} aria-live="polite">
        {copied ? <Check size={16} /> : <Share2 size={16} />}
        <span>{label}</span>
      </button>
      {manual && (
        <Dialog title="复制作品链接" onClose={() => setManual('')}>
          <input
            aria-label="作品链接"
            className="share-url"
            readOnly
            value={manual}
            onFocus={(e) => e.target.select()}
            onClick={(e) => e.currentTarget.select()}
          />
        </Dialog>
      )}
    </>
  )
}
