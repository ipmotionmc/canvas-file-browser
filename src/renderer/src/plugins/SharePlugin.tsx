import { useEffect, useRef, useState } from 'react'
import { Check, Copy, UserRound, X } from 'lucide-react'
import type { PluginInfo } from '@core/plugins'
import type { PhoneStatus } from '@core/phone'
import { Code, usePhone, keepPhone } from '../preferences/PhoneAccess'
import { useT } from '../preferences/i18n'
import { usePreferences } from '../preferences/store'
import { confirmed } from '../ui/confirm'
import { asked } from './asked'
import { pluginName, usePlugins } from './store'
import './share.css'

export const sharePlugin = (plugin: PluginInfo) => void asked<void>((done) => <Share plugin={plugin} done={done} />)

/** One plugin for colleagues on the same network: the link, who is in, and the end of it. */
function Share({ plugin, done }: { plugin: PluginInfo; done: () => void }) {
  const tr = useT(), locale = usePreferences((s) => s.locale), dialog = useRef<HTMLDialogElement>(null), status = usePhone((s) => s.status), [busy, setBusy] = useState(false), [copied, setCopied] = useState(false), api = window.desktop.phone, name = pluginName(plugin, locale)
  useEffect(() => { dialog.current!.querySelector<HTMLElement>('.primary')?.focus() }, [!!status?.shares.length])
  useEffect(() => { dialog.current!.showModal(); void api.status().then(keepPhone); return api.listen(keepPhone) }, [])
  const act = (work: Promise<PhoneStatus>) => { setBusy(true); void work.then(keepPhone).finally(() => setBusy(false)) }
  const share = status?.shares.find((s) => s.plugin === plugin.key), people = status?.guests.filter((g) => g.plugins.includes(plugin.key)) ?? []
  const stop = async () => { if (!people.some((g) => g.online) || await confirmed({ title: tr('停止分享「{name}」吗？').replace('{name}', name), detail: tr('正在使用的同事会立即断开。以后再打开，允许过的同事不用重新允许。'), action: tr('停止分享') })) act(api.share(plugin.key, false)) }
  const remove = async (id: string, who: string) => { if (await confirmed({ title: tr('移除「{name}」吗？').replace('{name}', who), detail: tr('对方会立即断开，之后要重新请求。已经保存的内容不受影响。'), action: tr('移除') })) act(api.dismiss(id, plugin.key)) }
  return <dialog ref={dialog} className="wb-dialog share-dialog" aria-labelledby="share-title" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); done() }}><div>
    <header><h3 id="share-title">{tr('把「{name}」分享给同事').replace('{name}', name)}</h3><button type="button" aria-label={tr('关闭')} onClick={() => done()}><X /></button></header>
    {!share ? <>
      <p>{tr('同事用电脑或手机的浏览器打开，和你用同一份数据，改动会马上看到。他们只能打开这个插件，看不到你的对话、文件和其他插件。')}</p>
      <ul className="share-notes">{plugin.manifest?.points && <li>{tr('其他插件给它添加的内容也能用，但有自己界面的插件不会一起分享。')}</li>}<li>{tr('要在同一个局域网，并且你的电脑开着唐伯虎。')}</li><li>{tr('局域网内的内容没有加密，只在信任的网络里使用，先不要放身份证号这类信息。')}</li><li>{tr('会一直分享，重启唐伯虎后自动恢复，直到你停止。')}</li></ul>
      {status && <OwnName name={status.owner} />}
      {status?.error && <p role="alert">{status.error}</p>}
      <footer><button type="button" className="primary" autoFocus disabled={busy} onClick={() => act(api.share(plugin.key, true))}>{tr('开始分享')}</button></footer>
    </> : <>
      {share.link ? <div className="share-link"><Code text={share.link} label={tr('分享二维码')} /><div>
        <strong>{tr('把链接发给同事')}</strong><p>{tr('对方填上名字后，你在这里核对数字并点「允许」。')}</p>
        <button type="button" className="primary" onClick={() => void window.desktop.copyText(share.link!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })}>{copied ? <Check /> : <Copy />}{tr(copied ? '已复制' : '复制链接')}</button></div></div>
        : <p role="alert">{tr('没有找到局域网，请先连接 Wi-Fi 或网线。')}</p>}
      <h4>{tr('可以使用的人')}</h4>
      {people.length ? <ul className="share-people">{people.map((g) => <li key={g.id}><UserRound /><span>{g.name}<small data-on={g.online || undefined}>{g.online ? tr('正在使用') : tr('上次使用') + ' ' + new Date(g.seenAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</small></span><button type="button" disabled={busy} onClick={() => void remove(g.id, g.name)}>{tr('移除')}</button></li>)}</ul> : <p>{tr('还没有同事加入。')}</p>}
      <OwnName name={status!.owner} />
      <footer><button type="button" className="share-stop" disabled={busy} onClick={() => void stop()}>{tr('停止分享')}</button><button type="button" onClick={() => done()}>{tr('完成')}</button></footer>
    </>}
  </div></dialog>
}

/** Colleagues see it beside what the user changed. Left empty, it is the name of the account on this computer. */
function OwnName({ name }: { name: string }) {
  const tr = useT(), [text, setText] = useState(name)
  useEffect(() => setText(name), [name])
  const save = (text: string) => { if (text.trim() !== name) void window.desktop.phone.call(text).then((next) => { keepPhone(next); setText(next.owner) }) }
  return <label className="share-name"><span>{tr('同事看到的你的名字')}</span><input value={text} maxLength={20} onChange={(e) => setText(e.target.value)} onBlur={(e) => save(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) save(e.currentTarget.value) }} /></label>
}

/** Anywhere in the client: a colleague opened the link and waits. */
export function JoinRequests() {
  const tr = useT(), locale = usePreferences((s) => s.locale), request = usePhone((s) => s.status?.joins[0]), plugin = usePlugins((s) => s.list.find((p) => p.key === request?.plugin)), dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (request) dialog.current?.showModal() }, [request?.id])
  if (!request) return null
  const answer = (allow: boolean) => void window.desktop.phone.admit(request.id, allow).then(keepPhone)
  return <dialog key={request.id} ref={dialog} className="wb-dialog phone-request" aria-labelledby="join-request" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => { e.preventDefault(); answer(false) }}>
    <UserRound aria-hidden />
    <h2 id="join-request">{tr('允许「{name}」使用「{plugin}」？').replace('{name}', request.name).replace('{plugin}', plugin ? pluginName(plugin, locale) : '')}</h2>
    <p>{tr('对方的屏幕上应该显示同一个数字')}</p>
    <output>{request.number}</output>
    <small>{request.address}</small>
    <footer><button onClick={() => answer(false)}>{tr('拒绝')}</button><button className="primary" onClick={() => answer(true)}>{tr('允许')}</button></footer>
  </dialog>
}
