import { useEffect, useRef, useState, type FormEvent } from 'react'
import { sizeText } from '../../../src/core/works'
import { call, type ApiError } from '../account-api'
import { full } from './stats'

interface Person { id: string; name: string; email: string; works: number; used: number; limit: number; blocked?: string }
interface Published { id: string; title: string; url: string; bytes: number; files: number; version: number; updated_at: number; disabled?: string; user: string; name: string }
interface Overview { users: Person[]; works: Published[]; reports: { work: string; reason: string; contact: string; created_at: number }[]; default_limit: number }
type Action = 'disable' | 'enable' | 'block' | 'unblock' | 'limit'
interface Ask { action: Action; id: string; title: string; label: string; value?: string }

const when = (at: number) => new Date(at).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })

/** What people published with a link: how much space each takes, and the ways to take something offline. */
export function Works({ failed }: { failed: (error: ApiError) => void }) {
  const [data, setData] = useState<Overview>(), [ask, setAsk] = useState<Ask>(), [said, say] = useState(''), [person, setPerson] = useState('')
  const load = () => call<Overview>('/admin/works').then(setData, failed)
  useEffect(() => { void load() }, [])
  async function change(action: Action, id: string, value = '') {
    try { await call('/admin/works', { action, id, value }); setAsk(undefined); say(''); await load() }
    catch (error) { say((error as Error).message) }
  }
  if (!data) return <p className="ad-empty" aria-busy="true">正在读取…</p>
  const { users, works, reports } = data, used = users.reduce((n, u) => n + u.used, 0), shown = person ? works.filter(w => w.user === person) : works
  const offline = (work: Published) => work.disabled
    ? <button onClick={() => void change('enable', work.id)}>恢复</button>
    : <button onClick={() => setAsk({ action: 'disable', id: work.id, title: `停用「${work.title}」`, label: '原因，作者会看到' })}>停用</button>
  return <>
    {said && !ask && <p role="alert" className="ad-said">{said}</p>}
    <div className="ad-grid three">
      <section className="ad-card"><h2>已用空间</h2><strong>{sizeText(used)}</strong><p>默认每人 <b>{sizeText(data.default_limit)}</b></p></section>
      <section className="ad-card"><h2>作品</h2><strong>{full(users.reduce((n, u) => n + u.works, 0))}</strong><p>来自 <b>{full(users.filter(u => u.works).length)}</b> 个用户</p></section>
      <section className="ad-card"><h2>举报</h2><strong>{full(reports.length)}</strong><p>{reports[0] ? '最近一次 ' + when(reports[0].created_at) : '还没有收到'}</p></section>
    </div>
    {reports.length > 0 && <section className="ad-card ad-section"><h2>举报</h2><div className="ad-table ad-plain"><table>
      <thead><tr><th>时间</th><th>作品</th><th>原因</th><th>联系方式</th><th /></tr></thead>
      <tbody>{reports.map((report, i) => {
        const work = works.find(w => w.id === report.work)
        return <tr key={i}><td>{when(report.created_at)}</td><td>{work ? <a href={work.url} target="_blank" rel="noreferrer">{work.title}</a> : report.work}</td><td className="ad-long">{report.reason}</td><td className="ad-long">{report.contact || '—'}</td><td>{work && offline(work)}</td></tr>
      })}</tbody></table></div></section>}
    <section className="ad-card ad-section"><h2>每个用户的用量</h2>{users.length ? <div className="ad-table ad-plain"><table>
      <thead><tr><th>用户</th><th>作品</th><th>已用 / 上限</th><th>状态</th><th /></tr></thead>
      <tbody>{users.map(user => <tr key={user.id}>
        <td title={user.id}>{user.name}<small>{user.email || user.id}</small></td><td>{full(user.works)}</td>
        <td>{sizeText(user.used)} / {sizeText(user.limit)}<progress max={1} value={user.limit ? Math.min(1, user.used / user.limit) : 1} aria-label={user.name + '的用量'} /></td>
        <td>{user.blocked ? '已停用：' + user.blocked : '正常'}</td>
        <td><button aria-pressed={person === user.id} onClick={() => setPerson(person === user.id ? '' : user.id)}>看作品</button>
          <button onClick={() => setAsk({ action: 'limit', id: user.id, title: '调整' + user.name + '的容量', label: '容量（MB），留空用默认', value: String(user.limit / (1 << 20)) })}>调容量</button>
          {user.blocked ? <button onClick={() => void change('unblock', user.id)}>恢复</button>
            : <button onClick={() => setAsk({ action: 'block', id: user.id, title: `停用${user.name}的全部作品，并禁止再发布`, label: '原因，用户会看到' })}>停用</button>}</td>
      </tr>)}</tbody></table></div> : <p className="ad-empty">还没有人发布过作品</p>}</section>
    <section className="ad-card ad-section"><h2>{person ? users.find(u => u.id === person)?.name + '的作品' : '最近更新的作品'}</h2><small>最多显示最近 200 个</small>{shown.length ? <div className="ad-table ad-plain"><table>
      <thead><tr><th>作品</th><th>用户</th><th>大小</th><th>更新时间</th><th>状态</th><th /></tr></thead>
      <tbody>{shown.map(work => <tr key={work.id}><td className="ad-long"><a href={work.url} target="_blank" rel="noreferrer">{work.title}</a></td><td>{work.name}</td><td>{sizeText(work.bytes)}</td><td>{when(work.updated_at)}</td><td>{work.disabled ? '已停用：' + work.disabled : '公开'}</td><td>{offline(work)}</td></tr>)}</tbody>
    </table></div> : <p className="ad-empty">没有作品</p>}</section>
    {ask && <Question key={ask.action + ask.id} ask={ask} said={said} close={() => { setAsk(undefined); say('') }} done={value => change(ask.action, ask.id, value)} />}
  </>
}

function Question({ ask, said, close, done }: { ask: Ask; said: string; close: () => void; done: (value: string) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null), [value, setValue] = useState(ask.value ?? ''), [busy, setBusy] = useState(false)
  useEffect(() => { dialog.current!.showModal() }, [])
  async function submit(event: FormEvent) { event.preventDefault(); setBusy(true); await done(value); setBusy(false) }
  return <dialog ref={dialog} className="ad-ask" aria-labelledby="ad-ask" onClose={close}><form onSubmit={submit}>
    <h2 id="ad-ask">{ask.title}</h2>
    <label>{ask.label}<input value={value} onChange={event => setValue(event.target.value)} maxLength={200} required={ask.action !== 'limit'} {...(ask.action === 'limit' && { inputMode: 'numeric', pattern: '[0-9]*' })} /></label>
    {said && <p role="alert">{said}</p>}
    <footer><button type="button" onClick={close}>取消</button><button className="ad-go" disabled={busy}>确定</button></footer>
  </form></dialog>
}
