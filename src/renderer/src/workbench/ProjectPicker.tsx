import { useT } from '../preferences/i18n'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, Folder, X } from 'lucide-react'
import type { Entry } from '@core/types'
import { host } from '../sources/runtime'
import { CLOUD_ROOT } from '@core/cloud'
import { parentPath } from '@core/fileGroup'

export function ProjectPicker({ close, choose }: { close: () => void; choose: (dir: Entry) => void }) {
  const tr = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const [path, go] = useState<string>(CLOUD_ROOT)
  const [dirs, list] = useState<Entry[]>()
  const [error, report] = useState('')
  const [name, edit] = useState('')
  const [busy, wait] = useState(false)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  useEffect(() => {
    let live = true
    list(undefined)
    report('')
    edit('')
    host.list(path).then(
      (items) => {
        if (live) list(items.filter((e) => e.kind === 'dir'))
      },
      () => {
        if (live) report(tr('目录读取失败，请返回上一级'))
      }
    )
    return () => {
      live = false
    }
  }, [path])
  const submit = async () => {
    if (!dirs || busy) return
    wait(true)
    try {
      let target = path
      if (name.trim()) {
        const created = await host.mkdir(path, name.trim())
        if (!created.ok) throw Error(created.error)
        target = created.path
      }
      const dir = await host.setRoot(target)
      if (dir?.kind !== 'dir') throw Error(tr('项目目录已不可用'))
      choose(dir)
      close()
    } catch (e) {
      report(e instanceof Error ? e.message : tr('打开项目失败'))
    } finally {
      wait(false)
    }
  }
  return createPortal(
    <dialog
      className="wb-dialog project-picker"
      aria-label={tr('选择项目目录')}
      ref={dialog}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        if (busy) e.preventDefault()
      }}
      onClose={close}
    >
      <header className="wb-heading">
        <strong>{tr('选择项目目录')}</strong>
        <button disabled={busy} onClick={close} aria-label={tr('关闭')}>
          <X size={16} />
        </button>
      </header>
      <button
        className="project-path"
        disabled={busy || path === CLOUD_ROOT}
        onClick={() => go(parentPath(path))}
        title={path}
      >
        <ArrowUp size={15} />
        {path}
      </button>
      <div className="project-dirs">
        {dirs?.map((d) => (
          <button key={d.id} disabled={busy} onClick={() => go(d.path)}>
            <Folder size={16} fill="#89baff" color="#478ef9" />
            {d.name}
          </button>
        ))}
        {!error && !dirs?.length && <small>{dirs ? tr('当前目录没有子文件夹，可直接用作项目目录') : tr('正在读取…')}</small>}
      </div>
      {error && <small role="alert">{error}</small>}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <input
          placeholder={tr('或新建子文件夹')}
          aria-label={tr('新文件夹名称')}
          value={name}
          disabled={busy}
          onChange={(e) => edit(e.target.value)}
        />
        <button disabled={!dirs || busy} type="submit">
          {name.trim() ? tr('新建并打开') : tr('用作项目目录')}
        </button>
      </form>
    </dialog>,
    document.querySelector('.wb')!
  )
}
