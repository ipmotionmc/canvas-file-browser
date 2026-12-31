import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight, ChartColumn, Check, Clock3, Download, Gift, LogOut, MonitorSmartphone, PartyPopper, RefreshCw, Wand2,
} from 'lucide-react'
import '../../src/brand/favicon'
import { sizeText } from '../../src/core/works'
import { ApiError, call, given, initial, tokens, type Grant, type Me } from './account-api'
import { SiteFooter, SiteHeader } from './site/Chrome'
import './site/site.css'
import './styles/account-page.css'

const download = '/canvas/download/'

function greeting() {
  const h = new Date().getHours()
  return h < 6 ? '夜深了' : h < 12 ? '上午好' : h < 14 ? '中午好' : h < 19 ? '下午好' : '晚上好'
}
const day = (ms: number) => new Date(ms).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
// The desktop client's browser sign-in: it opens this page with its loopback
// address, a state and a PKCE challenge; the user approves here.
const params = new URLSearchParams(location.search)
const authorize = params.get('client') === 'desktop' && params.get('redirect_uri') ? {
  redirect: params.get('redirect_uri')!, state: params.get('state') ?? '', challenge: params.get('code_challenge') ?? '', device: params.get('device_name') ?? '桌面客户端',
} : null
const loopback = (raw: string) => { try { const u = new URL(raw); return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) && u.pathname === '/callback' } catch { return false } }

const kindLabel: Record<string, string> = { signup: '新用户礼物', gift: '赠送', purchase: '购买', compensation: '补偿', adjustment: '调整' }

function Page() {
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [down, setDown] = useState(false)
  const [celebrate, setCelebrate] = useState<Grant[] | null>(null)

  const load = useCallback(async () => {
    try {
      const next = await call<Me>('/me?units=space')
      setMe(next)
      setDown(false)
      if (next.gift.unread.length) setCelebrate(next.gift.unread)
      return next
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setMe(null)
      else { setDown(true); setMe((m) => (m === undefined ? null : m)) }
      return null
    }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { document.title = me ? `${me.user.name} · 我的账户 · 唐伯虎` : '登录 · 唐伯虎' }, [me])

  return (
    <div className="ac-page">
      <SiteHeader root="../" here="account">
        {me && (
          <span className="ac-me">
            <span className="ac-avatar small">{initial(me.user.name)}</span>
            {me.user.name}
          </span>
        )}
      </SiteHeader>
      {down && <div className="ac-banner">服务暂时不可用，请稍后刷新页面。</div>}
      {me === undefined ? <div className="ac-loading" aria-busy="true"><span /></div>
        : me && authorize ? <Authorize me={me} request={authorize} onSwitch={async () => { await call('/auth/logout', {}).catch(() => {}); setMe(null) }} />
        : me ? <Dashboard me={me} reload={load} onLogout={async () => { await call('/auth/logout', {}).catch(() => {}); setMe(null) }} />
        : <SignIn client={!!authorize} onDone={(next) => { setMe(next); if (!authorize && next.gift.unread.length) setCelebrate(next.gift.unread) }} />}
      {celebrate && !authorize && (
        <Celebration gifts={celebrate} onClose={async () => {
          const ids = celebrate.map((g) => g.id)
          setCelebrate(null)
          await call('/me/gifts/read', { ids }).catch(() => {})
          void load()
        }} />
      )}
      <SiteFooter root="../" />
    </div>
  )
}

// ---------------------------------------------------------------- signed out

function SignIn({ onDone, client = false }: { onDone: (me: Me) => void; client?: boolean }) {
  const [mode, setMode] = useState<'register' | 'login'>(new URLSearchParams(location.search).get('mode') === 'login' ? 'login' : 'register')
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (mode === 'register' && password.length < 8) return setError('密码至少 8 位')
    setBusy(true)
    try {
      onDone(await call<Me>(mode === 'login' ? '/auth/login' : '/auth/register', mode === 'login' ? { email, password } : { email, password, name }))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="ac-signin">
      <section className="ac-pitch">
        <span className="ac-eyebrow">{client ? <><MonitorSmartphone size={15} />登录唐伯虎客户端</> : <><Gift size={15} />新用户礼物</>}</span>
        {client ? <h1>先登录唐伯虎账号，<br />再授权客户端</h1> : <h1>注册唐伯虎，<br />领一份 Token 礼物</h1>}
        <p>用同一个账号在官网查看余额和礼物，在客户端里用 Token 和 Agent 一起创作。</p>
        <ul>
          <li><span><Gift size={18} /></span><div><b>注册即可申请</b>团队审核后，礼物直接发到你的账户</div></li>
          <li><span><Wand2 size={18} /></span><div><b>用来创作</b>分镜、关键帧、成片，都在本地文件夹里完成</div></li>
          <li><span><MonitorSmartphone size={18} /></span><div><b>余额随时可查</b>每一笔礼物和用量都看得到</div></li>
        </ul>
      </section>
      <section className="ac-card">
        <div className="ac-tabs" role="tablist">
          <button role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'on' : ''} onClick={() => { setMode('register'); setError('') }}>注册</button>
          <button role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'on' : ''} onClick={() => { setMode('login'); setError('') }}>登录</button>
        </div>
        <form onSubmit={submit}>
          <label>邮箱<input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          {mode === 'register' && (
            <label>昵称<span className="ac-optional">选填</span><input autoComplete="nickname" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} placeholder="怎么称呼你" /></label>
          )}
          <label>密码<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password}
            onChange={(e) => setPassword(e.target.value)} placeholder={mode === 'register' ? '至少 8 位' : ''} required /></label>
          {error && <p className="ac-error" role="alert">{error}</p>}
          <button className="ac-primary" disabled={busy}>{busy ? '请稍候…' : mode === 'register' ? '注册并申请礼物' : '登录'}<ArrowRight size={17} /></button>
          <p className="ac-fine">{mode === 'register' ? '注册即表示你同意我们用这个邮箱联系你，发送账户和礼物相关的通知。' : '忘记密码请联系我们重置。'}</p>
        </form>
      </section>
    </main>
  )
}

// ---------------------------------------------------------------- signed in

function Dashboard({ me, reload, onLogout }: { me: Me; reload: () => Promise<Me | null>; onLogout: () => void }) {
  const [busy, setBusy] = useState(false)
  const refresh = async () => {
    setBusy(true)
    await Promise.all([reload(), new Promise((r) => setTimeout(r, 450))])
    setBusy(false)
  }
  const w = me.wallet
  const state = me.gift.state
  const welcome = me.records.find((g) => g.kind === 'signup') ?? me.records.at(-1)
  return (
    <main className="ac-dash">
      <div className="ac-hello">
        <div>
          <h1>{greeting()}，{me.user.name}</h1>
          <p>{me.user.email} · {day(me.user.created_at)}加入</p>
        </div>
        <button className="ac-ghost" onClick={refresh} disabled={busy}><RefreshCw size={15} className={busy ? 'ac-spin' : ''} />刷新</button>
      </div>

      <div className="ac-grid">
        <section className={'ac-balance' + (state === 'preparing' ? ' waiting' : '')}>
          <div className="ac-balance-top"><span>剩余 Token</span>{state === 'preparing' && <em><Clock3 size={13} />等待礼物</em>}</div>
          <strong>{w ? tokens(w.remaining) : '—'}</strong>
          {w && w.granted > 0 ? (
            <>
              <div className="ac-meter"><span style={{ width: `${Math.max(2, Math.min(100, (w.remaining / w.granted) * 100))}%` }} /></div>
              <small>累计获得 {tokens(w.granted)} · 已使用 {tokens(w.used)}</small>
              {w.expiring && <small className="ac-expiring">其中 {tokens(w.expiring.amount)} 将于 {day(w.expiring.at)}到期，请在此之前用完</small>}
            </>
          ) : <small>礼物到账后，余额会显示在这里</small>}
          {w?.media && w.media.granted > 0 && (
            <div className="ac-media">
              <span>媒体积分</span>
              <b>{w.media.available.toLocaleString('zh-CN')}</b>
              <small>生图、生视频用，和 Token 分开计算{w.media.held > 0 ? ` · 生成中预扣 ${w.media.held.toLocaleString('zh-CN')}` : ''}
                {w.media.expiring ? ` · 其中 ${w.media.expiring.amount.toLocaleString('zh-CN')} 将于 ${day(w.media.expiring.at)}到期` : ''}</small>
            </div>
          )}
          {me.space && (
            <div className="ac-media">
              <span>云盘空间</span>
              <b>{sizeText(me.space.used)} / {sizeText(me.space.limit)}</b>
              <small>{me.space.used > me.space.limit ? '已超出上限，删除一些作品后才能再发布' : '存放你分享的作品，删除作品就退回来'}</small>
            </div>
          )}
        </section>

        <GiftProgress state={state} welcome={welcome} busy={busy} refresh={refresh} />
      </div>

      <div className="ac-grid two">
        <section className="ac-panel">
          <h2>开始创作</h2>
          <ol className="ac-steps">
            <li className="done"><span><Check size={14} /></span><div><b>注册唐伯虎账号</b>就是现在这个账号</div></li>
            <li className={w && w.granted > 0 ? 'done' : ''}><span>{w && w.granted > 0 ? <Check size={14} /> : 2}</span><div><b>收到 Token 礼物</b>{w && w.granted > 0 ? `已到账 ${tokens(w.granted)}` : '审核通过后自动到账'}</div></li>
            <li><span>3</span><div><b>下载客户端，登录这个账号</b>在本地文件夹里和 Agent 一起创作</div></li>
          </ol>
          <a className="ac-primary inline" href={download}><Download size={16} />下载客户端</a>
        </section>

        <section className="ac-panel">
          <h2>获得记录</h2>
          {me.records.length === 0 ? (
            <div className="ac-empty"><Gift size={26} /><p>还没有记录。礼物到账后会出现在这里。</p></div>
          ) : (
            <ul className="ac-records">
              {me.records.map((g) => (
                <li key={g.id}>
                  <span className={'ac-kind k-' + g.kind}><Gift size={15} /></span>
                  <div><b>{g.title}</b><small>{kindLabel[g.kind] ?? '积分'} · {day(g.created_at)}{g.expires_at ? (g.expired ? ' · 已过期' : ` · ${day(g.expires_at)}到期`) : ''}</small></div>
                  <em className={g.amount < 0 ? 'minus' : ''}>{g.amount > 0 ? '+' : ''}{g.unit && g.unit !== 'token' ? given(g.amount, g.unit).join(' ') : tokens(g.amount)}</em>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="ac-account">
        <span>账户 ID <code>{me.user.id}</code></span>
        {me.admin && <a className="ac-ghost" href="/canvas/admin/"><ChartColumn size={15} />后台</a>}
        <button className="ac-ghost" onClick={onLogout}><LogOut size={15} />退出登录</button>
      </div>
    </main>
  )
}

function GiftProgress({ state, welcome, busy, refresh }: { state: Me['gift']['state']; welcome?: Grant; busy: boolean; refresh: () => void }) {
  if (state === 'disabled')
    return <section className="ac-gift off"><h2>账户已暂停</h2><p>如有疑问请联系我们。</p></section>
  if (state === 'unavailable')
    return <section className="ac-gift off"><h2>暂时读不到礼物状态</h2><p>请稍后刷新页面。</p></section>
  const arrived = state !== 'preparing'
  const steps: { label: string; note: ReactNode; status: 'done' | 'doing' | 'todo' }[] = [
    { label: '注册成功', note: '账号已创建', status: 'done' },
    { label: '礼物审核', note: arrived ? '已通过' : '团队正在为你准备', status: arrived ? 'done' : 'doing' },
    { label: '礼物到账', note: arrived && welcome ? `+${given(welcome.amount, welcome.unit)[0]}` : '到账后自动显示', status: arrived ? 'done' : 'todo' },
  ]
  return (
    <section className={'ac-gift' + (arrived ? ' arrived' : '')}>
      <div className="ac-gift-head">
        <span className="ac-giftbox" aria-hidden><Gift size={26} /></span>
        <div>
          <h2>{arrived ? '礼物已到账' : '正在为你准备礼物'}</h2>
          <p>{arrived ? (welcome ? `${welcome.title} · ${given(welcome.amount, welcome.unit).join(' ')}` : '欢迎来到唐伯虎') : '新用户礼物由团队审核后发放，通常一个工作日内到账，稍后回来刷新看看。'}</p>
        </div>
      </div>
      <ol className="ac-track">
        {steps.map((s) => (
          <li key={s.label} className={s.status}>
            <span>{s.status === 'done' ? <Check size={13} /> : null}</span>
            <b>{s.label}</b>
            <small>{s.note}</small>
          </li>
        ))}
      </ol>
      {!arrived && <button className="ac-ghost" onClick={refresh} disabled={busy}><RefreshCw size={15} className={busy ? 'ac-spin' : ''} />看看到了没有</button>}
    </section>
  )
}

function Celebration({ gifts, onClose }: { gifts: Grant[]; onClose: () => void }) {
  const totals = (['token', 'media', 'space'] as const).map(unit => given(gifts.reduce((s, g) => s + ((g.unit ?? 'token') === unit ? Math.max(0, g.amount) : 0), 0), unit))
    .filter((_, i) => gifts.some(g => (g.unit ?? 'token') === ['token', 'media', 'space'][i]))
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [onClose])
  return (
    <div className="ac-overlay" role="dialog" aria-modal="true" aria-label="你收到一份礼物" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ac-celebrate">
        <div className="ac-sparkles" aria-hidden>{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ ['--i' as string]: i }} />)}</div>
        <span className="ac-giftbox big"><PartyPopper size={34} /></span>
        <p className="ac-celebrate-kicker">你收到{gifts.length > 1 ? ` ${gifts.length} 份` : '一份'}礼物</p>
        {totals.map(([amount, name]) => <strong key={name} className="ac-celebrate-amount">{amount}<small>{name}</small></strong>)}
        <p className="ac-celebrate-title">{gifts.length === 1 ? gifts[0].title : gifts.map((g) => g.title).join('、')}</p>
        {gifts.length === 1 && gifts[0].note && <p className="ac-celebrate-note">{gifts[0].note}</p>}
        <button className="ac-primary" onClick={onClose}>收下礼物</button>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)

// ---------------------------------------------------------------- authorize the desktop client

function Authorize({ me, request, onSwitch }: { me: Me; request: NonNullable<typeof authorize>; onSwitch: () => void }) {
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'denied'>('ask')
  const [error, setError] = useState('')
  const valid = loopback(request.redirect)
  const approve = async () => {
    setState('busy'); setError('')
    try {
      const out = await call<{ redirect: string }>('/device/authorize', {
        redirect_uri: request.redirect, state: request.state, code_challenge: request.challenge, device_name: request.device,
      })
      setState('done')
      location.href = out.redirect
    } catch (e) {
      setError((e as Error).message)
      setState('ask')
    }
  }
  const deny = () => {
    setState('denied')
    if (valid) location.href = request.redirect + '?' + new URLSearchParams({ error: 'access_denied', state: request.state })
  }
  return (
    <main className="ac-authorize">
      <section className="ac-card">
        <span className="ac-giftbox"><MonitorSmartphone size={26} /></span>
        <h1>授权唐伯虎客户端登录</h1>
        <p className="ac-lead">「{request.device}」请求使用你的唐伯虎账号。授权后，这台电脑上的唐伯虎客户端会使用这个账号的额度：和 AI 模型对话用 Token，生图、生视频用媒体积分。</p>
        <div className="ac-who">
          <span className="ac-avatar">{initial(me.user.name)}</span>
          <div><b>{me.user.name}</b><small>{me.user.email}</small></div>
          <button className="ac-link" onClick={onSwitch}>换个账号</button>
        </div>
        <ul className="ac-scopes">
          <li><Check size={15} />查看你的昵称、邮箱和余额</li>
          <li><Check size={15} />在这台电脑上用你的额度和 AI 模型对话、生图、生视频</li>
        </ul>
        {!valid && <p className="ac-error">这个授权请求的回跳地址不是本机客户端，已拒绝。</p>}
        {error && <p className="ac-error" role="alert">{error}</p>}
        {state === 'done' ? <p className="ac-done"><Check size={16} />已授权，正在回到客户端…</p>
          : state === 'denied' ? <p className="ac-fine">已取消，可以关闭这个页面。</p>
          : <div className="ac-actions">
              <button className="ac-ghost" onClick={deny} disabled={state === 'busy'}>取消</button>
              <button className="ac-primary" onClick={approve} disabled={!valid || state === 'busy'}>{state === 'busy' ? '正在授权…' : '授权'}<ArrowRight size={17} /></button>
            </div>}
        <p className="ac-fine">只有在你自己的电脑上点了"登录"才会看到这个页面。如果不是你发起的，请点取消。</p>
      </section>
    </main>
  )
}
