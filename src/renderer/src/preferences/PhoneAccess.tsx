import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, RefreshCw, Smartphone, Trash2 } from 'lucide-react'
import { create } from 'zustand'
import type { PhoneStatus } from '@core/phone'
import { qrCode } from '@core/qr'
import { Select } from '../ui/Select'
import { useT } from './i18n'

export const usePhone = create<{ status?: PhoneStatus }>(() => ({}))
const keep = (status: PhoneStatus) => usePhone.setState({ status })
export const keepPhone = keep

export function Code({ text, label }: { text: string; label: string }) {
  const { path, size } = useMemo(() => {
    const rows = qrCode(text)
    // Dark on white in every theme: some scanners do not read the inverse.
    return { size: rows.length + 8, path: rows.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])).join('') }
  }, [text])
  return <svg className="phone-code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges"><rect width={size} height={size} fill="#fff" /><path d={path} fill="#111" /></svg>
}

/** Settings: turn it on, scan, and see who is in. */
export function PhoneAccess() {
  const t = useT(), api = window.desktop.phone, status = usePhone(s => s.status)
  const [busy, setBusy] = useState(false), [copied, setCopied] = useState(false)
  useEffect(() => { void api.status().then(keep) }, [api])
  const act = (work: Promise<PhoneStatus>) => { setBusy(true); void work.then(keep).finally(() => setBusy(false)) }
  if (!status) return null
  return <>
    <label className="pref-row">
      <span>{t('允许手机访问')}<span className="update-detail">{t('手机和电脑在同一个 Wi-Fi 时，用手机看画布、改表格、生成素材、和 Agent 对话。')}</span></span>
      <input type="checkbox" role="switch" checked={status.on} disabled={busy} onChange={e => act(api.enable(e.target.checked))} />
    </label>
    {status.error && <p className="phone-note" role="alert">{t('没有打开：')}{status.error}</p>}
    {status.on && (status.link ? <div className="phone-pair">
      <Code text={status.link} label={t('连接二维码')} />
      <div>
        <strong>{t('用手机相机扫码')}</strong>
        <p>{t('扫码后，在电脑上核对数字并点「允许」。每个二维码只能用一次，5 分钟内有效。')}</p>
        <div className="phone-address">
          {status.addresses.length > 1 ? <Select label={t('电脑的网络地址')} value={new URL(status.address!).hostname} options={status.addresses.map(value => ({ value, label: value }))} onChange={value => act(api.choose(value))} /> : <code>{status.address!.replace('http://', '')}</code>}
          <button type="button" title={t('复制连接地址')} aria-label={t('复制连接地址')} onClick={() => void window.desktop.copyText(status.link!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })}>{copied ? <Check /> : <Copy />}</button>
          <button type="button" title={t('换一个二维码')} aria-label={t('换一个二维码')} onClick={() => act(api.renew())}><RefreshCw /></button>
        </div>
      </div>
    </div> : <p className="phone-note" role="alert">{t('没有找到局域网，请先连接 Wi-Fi 或网线。')}</p>)}
    {!!status.devices.length && <>
      <h3>{t('已允许的手机')}</h3>
      <ul className="phone-devices">{status.devices.map(d => <li key={d.id}>
        <Smartphone /><span>{d.name}<small>{d.online ? t('正在使用') : t('上次使用') + ' ' + new Date(d.seenAt).toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' })}{d.address && ' · ' + d.address}</small></span>
        <button type="button" onClick={() => act(api.remove(d.id))}><Trash2 />{t('移除')}</button>
      </li>)}</ul>
    </>}
    <p className="phone-note">{t('手机跟随电脑打开的项目，不能查看账号、密钥，也不能安装软件。允许的手机可以让 Agent 在这台电脑上执行任务，请只允许自己的手机，并只在信任的网络中使用。每次启动客户端都需要重新打开。')}</p>
  </>
}

/** Anywhere in the client: a phone scanned the code and waits. */
export function PhoneRequests() {
  const t = useT(), api = window.desktop.phone, request = usePhone(s => s.status?.requests[0])
  const dialog = useRef<HTMLDialogElement>(null)
  // What was shared before is there again before the window is.
  useEffect(() => { void api.status().then(keep); return api.listen(keep) }, [api])
  useEffect(() => { if (request) dialog.current?.showModal() }, [request?.id])
  if (!request) return null
  const answer = (allow: boolean) => void api.answer(request.id, allow).then(keep)
  return <dialog key={request.id} ref={dialog} className="wb-dialog phone-request" aria-labelledby="phone-request" onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); answer(false) }}>
    <Smartphone aria-hidden />
    <h2 id="phone-request">{t('允许「{name}」使用这台电脑？').replace('{name}', t(request.name))}</h2>
    <p>{t('手机上应该显示同一个数字')}</p>
    <output>{request.number}</output>
    <small>{request.address}</small>
    <footer><button onClick={() => answer(false)}>{t('拒绝')}</button><button className="primary" onClick={() => answer(true)}>{t('允许')}</button></footer>
  </dialog>
}
