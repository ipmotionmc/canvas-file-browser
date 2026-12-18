import { useT } from '../preferences/i18n'
import { host } from '../sources/runtime'
import { Fragment, useLayoutEffect, useRef } from 'react'
import { useUi, type Crumb } from './store'
import { jumpToPath, toast } from './ops'
import { splitFilePath } from './pathSegments'
import { Icon } from './Icon'

export function ClickablePath({ path, kind = 'dir', label, compact = false, crumbs = [] }: {
  path: string
  kind?: 'dir' | 'file'
  label: string
  compact?: boolean
  crumbs?: Crumb[]
}) {
  const tr = useT()
  const jumping = useUi(s => s.pathJumping)
  const renaming = useUi(s => s.renaming)
  const track = useRef<HTMLElement>(null)
  const parts = splitFilePath(path, host.platform === 'win32')
  useLayoutEffect(() => {
    if (compact && track.current) track.current.scrollLeft = track.current.scrollWidth
  }, [path, compact])
  const copy = async () => {
    try { await host.copyText(path); toast(tr('已复制完整路径'), { kind: 'ok' }) }
    catch { toast('复制路径失败，请重试', { kind: 'bad' }) }
  }
  return (
    <div className={'file-path' + (compact ? ' compact' : '')}>
      {!compact && <div className="file-path-heading"><span>{label}</span><small>点击任一级跳转</small></div>}
      <div className="file-path-row">
        <nav className="file-path-segments" aria-label={label} title={path} ref={track}>
          {parts.map((part, i) => {
            const isFile = kind === 'file' && i === parts.length - 1
            const crumb = crumbs.find(c => c.path === part.path)
            return <Fragment key={part.path}>
              {i > 0 && parts[i - 1].path !== parts[0].path && <span className="path-separator" aria-hidden="true">{host.platform === 'win32' ? '\\' : '/'}</span>}
              <button type="button" disabled={jumping || !!renaming} className={i === parts.length - 1 ? 'path-leaf' : ''}
                data-crumb-id={crumb?.id} title={isFile ? `在画布中定位文件：${part.path}` : `跳转到：${part.path}`}
                aria-label={`${isFile ? '定位文件' : '跳转到'} ${part.path}`}
                onClick={() => void jumpToPath(part.path)}>{part.name}</button>
            </Fragment>
          })}
        </nav>
        <button className="path-copy" type="button" aria-label={`复制${label}`} title={tr('复制完整路径')} onClick={() => void copy()}><Icon name="copy" size={13} /></button>
      </div>
    </div>
  )
}
