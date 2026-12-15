import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, FileText, FileVideo, Image, Table2 } from 'lucide-react'
import { nodePath, presentationAt } from '@core/operations'
import { Dialog } from '../Dialog'
import { bundleFilename } from '../resources'
import type { ReplayCase } from '../cases'
import type { Controller } from './useReplayController'
import { formatTime } from './format'
import { opIcon, opLabel } from './operationLabels'
import { Icon } from '../icons'
import { Pacing } from './Pacing'

export function PlayerPanels({ c, item, filename }: { c: Controller; item?: ReplayCase; filename?: string }) {
  const close = () => c.setPanel(null)
  switch (c.panel) {
    case 'embed':
      return <Embed c={c} item={item} filename={filename} />
    case 'pacing':
      return (
        <Pacing
          segments={c.edit}
          operations={c.bundle.operations}
          recommended={c.recommended}
          sourceDuration={c.bundle.sourceDuration}
          onClose={close}
          onApply={(next) => c.changeTiming('edited', next)}
          original={c.original}
          onOriginal={() => c.changeTiming('original')}
        />
      )
    case 'files':
      return (
        <Dialog title="成果文件" className="files-panel" onClose={close}>
          <p>选择文件会跳到回放结尾，可在预览中切换历史版本。</p>
          <div className="deliverable-links">
            {!c.finalFiles.length && <p>回放结束时没有可查看的文件。</p>}
            {c.finalFiles.map((n) => {
              const version = c.finalState.versions[n.versionIds.at(-1)!]
              const mime = c.bundle.resources[version.resourceId].mime
              const Mark = mime.startsWith('image/')
                ? Image
                : mime.startsWith('video/')
                  ? FileVideo
                  : n.name.endsWith('.csv')
                    ? Table2
                    : FileText
              return (
                <button key={n.id} onClick={() => c.viewFinal(n.id)}>
                  <Mark size={19} />
                  <span>{nodePath(c.finalState, n.id)}</span>
                  <small>{n.versionIds.length} 个版本</small>
                </button>
              )
            })}
          </div>
        </Dialog>
      )
    default:
      return <Outline c={c} chapters={c.panel === 'chapters'} />
  }
}

function Outline({ c, chapters }: { c: Controller; chapters: boolean }) {
  const close = () => c.setPanel(null)
  const focus = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    focus.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
  }, [])
  const ops = chapters
    ? []
    : c.bundle.operations.filter(
        (op) =>
          ![
            'message.text.appended',
            'message.text.replaced',
            'message.completed',
            'canvas.selection.changed',
          ].includes(op.type)
      )
  const current = ops.findLast((op) => op.sequence <= c.state.sequence)
  const entries = chapters
    ? c.chapters
    : ops.map((op) => ({ id: op.id, title: opLabel(op), time: presentationAt(c.segments, op.at) }))
  return (
    <Dialog title={chapters ? '章节目录' : '过程记录'} onClose={close} className="outline">
      <div className="events">
        {!entries.length && <p>这段回放没有可跳转的记录。</p>}
        {entries.map(({ id, title, time }, i) => {
          const active = (chapters ? c.chapter : current)?.id === id
          return (
            <button
              key={id}
              ref={active ? focus : null}
              aria-current={active}
              onClick={() => {
                c.seek(time)
                close()
              }}
            >
              {chapters ? <b>{String(i + 1).padStart(2, '0')}</b> : <Icon name={opIcon(ops[i])} size={15} />}
              <span>{title}</span>
              <time>{formatTime(time)}</time>
            </button>
          )
        })}
      </div>
      {chapters && (
        <button className="link" onClick={() => c.openPanel('events')}>
          查看过程记录
        </button>
      )}
    </Dialog>
  )
}

function Embed({ c, item, filename }: { c: Controller; item?: ReplayCase; filename?: string }) {
  const [copied, setCopied] = useState(false)
  const url = new URL(location.pathname, location.origin)
  url.searchParams.set('embed', '1')
  const file = filename ?? bundleFilename(c.bundle.id)
  if (item && c.edit === c.recommended) url.searchParams.set('case', item.id)
  else url.searchParams.set('replay', c.edit === c.recommended ? file : bundleFilename(c.bundle.id))
  const local = (!item && !filename) || c.edit !== c.recommended
  const code =
    '<iframe src="' +
    url.href +
    '" title="素材画布交互回放" width="100%" height="640" style="border:0" loading="lazy" allow="fullscreen"></iframe>'
  const field = useRef<HTMLTextAreaElement>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
    } catch {
      field.current?.select()
    }
  }
  return (
    <Dialog title="嵌入官网" onClose={() => c.setPanel(null)}>
      <p>
        {local
          ? '请先导出回放，将 ' +
            bundleFilename(c.bundle.id) +
            ' 和播放器部署在同一目录。导入的文件不会自动上传。'
          : '将下方代码粘贴到网页中，即可嵌入这段交互回放。'}
      </p>
      <textarea
        ref={field}
        aria-label="嵌入代码"
        className="embed-code"
        readOnly
        value={code}
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="embed-actions">
        <button className="primary" onClick={copy}>
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? '已复制' : '复制代码'}
        </button>
        {local ? (
          <button
            onClick={() => {
              c.download()
              c.setPanel(null)
            }}
          >
            导出回放包
          </button>
        ) : (
          <a href={url.href} target="_blank" rel="noreferrer">
            打开纯播放器
            <ExternalLink size={14} />
          </a>
        )}
      </div>
    </Dialog>
  )
}
