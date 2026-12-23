import { useEffect, useState } from 'react'
import { Gift } from 'lucide-react'
import { ACCOUNT_PAGE, API, call, initial, tokens, type Me } from './account-api'

/** The header's way into the account page: sign in, or who you are and what you have. */
export function Account() {
  const [available, setAvailable] = useState(false)
  const [me, setMe] = useState<Me | null>(null)
  useEffect(() => {
    // Only where the backend is deployed: elsewhere (an embed, a preview) there's no account.
    fetch(API + '/healthz').then((r) => {
      if (!r.ok) return
      setAvailable(true)
      call<Me>('/me').then(setMe, () => setMe(null))
    }, () => {})
  }, [])
  if (!available) return null
  if (!me) return <a className="account-signin" href={ACCOUNT_PAGE}>登录 / 注册</a>
  return (
    <a className="account-chip" href={ACCOUNT_PAGE} aria-label="我的账户">
      <span className="account-avatar">{initial(me.user.name)}</span>
      {me.gift.state === 'preparing' ? (
        <span className="account-chip-text preparing"><Gift size={14} />礼物准备中</span>
      ) : me.wallet ? (
        <span className="account-chip-text">{tokens(me.wallet.remaining)}</span>
      ) : null}
      {me.gift.state === 'new' && <span className="account-dot" aria-label="有新礼物" />}
    </a>
  )
}
