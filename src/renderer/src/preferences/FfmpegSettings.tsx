import { Clapperboard, CircleCheck } from 'lucide-react'
import { useRuntime } from '../agent/runtime'
import { RuntimeChoice } from './RuntimeChoice'
import { useT } from './i18n'
import './welcome.css'

/** FFmpeg cuts and assembles videos, runs video plugins and the commands agents write. People without it install ours. */
export function FfmpegSettings() {
  const t = useT()
  const runtime = useRuntime('ffmpeg')
  const status = runtime.status
  const installed = status?.state === 'installed'
  const ours = installed && (status.preferred || !status.system)
  const line = !status ? t('正在检测…')
    : ours ? t('正在使用唐伯虎提供的 FFmpeg')
    : status.system ? t('正在使用本机的 FFmpeg') + ' · ' + status.system
    : t('未找到 FFmpeg')
  return (
    <div className="codex-connection ffmpeg-settings">
      <div className="setup-line">
        <div className="setup-symbol">{ours || status?.system ? <CircleCheck /> : <Clapperboard />}</div>
        <div className="setup-description">
          <strong>FFmpeg</strong> {ours && <small>{status.installed ?? status.version}</small>}
          <div role="status">{line}</div>
        </div>
      </div>
      <div className="setup-note">{t('剪辑合成、视频插件和 Agent 处理视频都用它。')}</div>
      {runtime.available && <RuntimeChoice runtime={runtime} name="FFmpeg" hasOwn={!!status?.system}
        blurb={t('装在唐伯虎自己的目录，不改动系统设置。')} />}
      {runtime.available && <div className="setup-note runtime-license">{t('唐伯虎提供的 FFmpeg 为 GPL 版本，安装目录里附有许可证和源码说明。')}</div>}
    </div>
  )
}
