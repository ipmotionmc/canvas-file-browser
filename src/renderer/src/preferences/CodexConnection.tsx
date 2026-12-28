import { useEffect, useRef, useState } from 'react'
import { CircleCheck, ArrowRight, Terminal, LoaderCircle, ExternalLink, RotateCw, Download } from 'lucide-react'
import type { CodexSetup, SetupAction } from '@core/codexSetup'
import { useRuntime } from '../agent/runtime'
import { useT } from './i18n'
import { useAgent } from '../agent/store'
import { native } from '../sources/runtime'
import './welcome.css'

const statuses: Record<CodexSetup['status'], string> = {
  missing: '未找到 Codex CLI，请先安装',
  broken: 'Codex CLI 无法启动，请更新或重新安装',
  signedOut: '尚未登录 Codex',
  signedIn: '已登录，等待验证',
  loginFailed: '登录未完成，请重试',
  limited: '当前账号额度不足或已限流，请稍后重试',
  model: '当前模型不可用，请检查 Codex 的模型设置',
  unavailable: '无法连接，请检查网络和 CLI 配置后重试',
  ready: '已收到模型回复',
}

export function CodexConnection({ enter, hasFolder }: { enter?: () => void; hasFolder?: boolean }) {
  const t = useT()
  const [result, update] = useState<CodexSetup>()
  const [busy, setBusy] = useState<SetupAction>()
  const [cancelled, setCancelled] = useState(false)
  const pending = useRef(false)
  const alive = useRef(false)
  const api = window.desktop.agent
  async function run(action: SetupAction) {
    if (pending.current) return
    pending.current = true
    setBusy(action)
    setCancelled(false)
    try {
      const next = await api.setup(action)
      if (!alive.current) return
      update(next)
      if (next.status === 'ready') {
        if (enter) enter()
        else void useAgent.getState().refreshInstallations('codex')
      }
    } catch { if (alive.current) update({ status: 'unavailable' }) }
    finally { pending.current = false; if (alive.current) setBusy(undefined) }
  }
  useEffect(() => {
    alive.current = true
    void run('inspect')
    return () => {
      alive.current = false
      if (pending.current) void api.cancelSetup()
    }
  }, [])
  // Without a Codex of their own, people install the one this app hosts. Others may choose it too. Either way it is detected again.
  const runtime = useRuntime('codex', () => {
    void run('inspect')
    void useAgent.getState().refreshInstallations('codex')
  })
  const own = runtime.status
  const status = result?.status
  const install = status === 'missing' || status === 'broken'
  const login = status === 'signedOut' || status === 'loginFailed'
  const check = !install && !login
  const installing = install && runtime.busy
  const message = installing ? (own?.state === 'unpacking' ? t('正在安装…') : t('正在下载 Codex') + ' ' + (own?.progress ?? 0) + '%')
    : busy === 'test' ? t('正在等待模型回复…') : busy === 'login' ? t('请在浏览器完成登录')
    : busy || !status ? t('正在检测…')
    : install && own?.state === 'failed' ? t('安装没有完成') + (own.error ? '：' + own.error : '')
    : t(statuses[status])
  const oneClick = install && runtime.available && own?.state !== 'installed'
  const megabytes = runtime.megabytes
  const canTest = !busy && check && (!enter || hasFolder)
  return (
    <div className="codex-connection">
      <div className="setup-line">
        <div className="setup-symbol">{busy || installing ? <LoaderCircle className="setup-spin" /> : status === 'ready' ? <CircleCheck /> : <Terminal />}</div>
        <div className="setup-description">
          <strong>Codex CLI</strong> <small>{result?.version}</small>
          <div role="status">{message}{!busy && result?.account && ' · ' + t(result.account)}</div>
        </div>
        {busy && busy !== 'inspect' && <button disabled={cancelled} onClick={() => { setCancelled(true); void api.cancelSetup() }}>{t('取消')}</button>}
        {installing && <button disabled={own?.state === 'unpacking'} onClick={runtime.cancel}>{t('取消')}</button>}
        {!busy && !installing && oneClick && <button className="setup-install" onClick={runtime.install}>
          <Download /> {t('一键安装')}{megabytes ? ' · ' + megabytes + ' MB' : ''}
        </button>}
        {!busy && !installing && install && native && <button onClick={() => void api.installGuide()}>{t('安装指南')} <ExternalLink /></button>}
        {!busy && login && native && <button onClick={() => void run('login')}>{t('登录 Codex')} <ExternalLink /></button>}
        {!busy && !installing && <button className="setup-refresh" aria-label={t('重新检测')} title={t('重新检测')} onClick={() => void run('inspect')}><RotateCw /></button>}
      </div>
      {installing && <progress className="setup-progress" max={100} value={own?.progress ?? 0} aria-label={t('正在下载 Codex')} />}
      {oneClick && !installing && <div className="setup-note">{t('没有安装 Codex 也可以直接用：一键安装官方 Codex 到唐伯虎自己的目录，不改动系统设置。登录唐伯虎账号后用账号额度，无需 OpenAI 账号。')}</div>}
      {status && !install && runtime.available && own && <OwnCodex runtime={runtime} />}
      {check && <div className="setup-note">{t('验证会发一条简短的测试消息，可能消耗少量额度，不包含项目文件。')}</div>}
      <div className="setup-actions">
        {enter && <button className="setup-later" disabled={!hasFolder || !!busy} onClick={enter}>{t('先浏览文件')}</button>}
        {check && <button className="setup-confirm" disabled={!canTest} onClick={() => void run('test')}>
          {t(enter ? '验证并进入' : '测试连接')}{enter && <ArrowRight />}
        </button>}
      </div>
    </div>
  )
}

/** For people who have their own Codex: the copy 唐伯虎 tested, to download and use instead, or go back. */
function OwnCodex({ runtime }: { runtime: ReturnType<typeof useRuntime> }) {
  const t = useT()
  const { status, busy } = runtime
  if (!status) return null
  const installed = status.state === 'installed'
  const line = busy ? (status.state === 'unpacking' ? t('正在安装…') : t('正在下载') + ' ' + (status.progress ?? 0) + '%')
    : installed ? (status.preferred ? t('正在使用，本机原有的 Codex 不受影响') : t('已下载，当前使用本机的 Codex'))
    : status.state === 'failed' ? t('安装没有完成') + (status.error ? '：' + status.error : '')
    : t('唐伯虎测试过的版本，装在唐伯虎自己的目录，不影响本机的 Codex')
  return (
    <div className="runtime-choice" data-preferred={installed && status.preferred}>
      <div className="runtime-choice-text">
        <strong>{t('唐伯虎提供的 Codex')} <small>{status.version}</small></strong>
        <div role="status">{line}</div>
      </div>
      {busy && <button disabled={status.state === 'unpacking'} onClick={runtime.cancel}>{t('取消')}</button>}
      {!busy && !installed && <button className="setup-install" onClick={runtime.install}>
        <Download /> {t('下载并使用')}{runtime.megabytes ? ' · ' + runtime.megabytes + ' MB' : ''}
      </button>}
      {installed && <button className={status.preferred ? '' : 'setup-install'} onClick={() => runtime.use(!status.preferred)}>
        {status.preferred ? t('改用本机 Codex') : t('使用这个')}
      </button>}
      {installed && <button className="runtime-remove" onClick={runtime.remove}>{t('删除')}</button>}
      {busy && <progress className="setup-progress" max={100} value={status.progress ?? 0} aria-label={t('正在下载')} />}
    </div>
  )
}
