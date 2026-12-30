import { ChevronLeft, Ellipsis } from 'lucide-react'
import type { Entry } from '@core/types'
import { nodeTitle } from '@core/seed'
import { useT } from '../preferences/i18n'
import { showPopup } from '../ui/CanvasMenu'
import { host } from '../sources/runtime'
import { contextMenu } from '../ui/ops'
import { useUi } from '../ui/store'
import { OriginButton } from '../workbench/SeedStudio'
import { goBack } from './nav'

/** An open file takes the whole screen. This is its name and the way out. */
export function PhoneFileBar({ file, dir }: { file: Entry; dir: Entry }) {
  const tr = useT(), media = ['image', 'video', 'audio'].includes(file.fileType ?? '')
  const count = useUi(s => s.preview && s.preview.files.length > 1 ? s.preview.index + 1 + ' / ' + s.preview.files.length : '')
  return <header className="phone-bar">
    <button type="button" className="phone-back" aria-label={tr('返回')} onClick={goBack}><ChevronLeft /></button>
    <div><h2>{nodeTitle(file.name)}</h2>{media && count && <small>{count}</small>}</div>
    {media && <OriginButton key={file.path} entry={file} />}
    <button type="button" aria-label={tr('文件操作')} aria-haspopup="menu" onClick={async () => {
      if (!media) return void contextMenu({ x: 0, y: 0, target: file, dir, isRoot: false })
      const id = await showPopup([{ id: 'title', label: file.name, enabled: false }, { type: 'separator' }, { id: 'open', label: tr('下载到手机') }, { id: 'more', label: tr('更多操作') }], 0, 0)
      if (id === 'open') void host.open(file.path)
      if (id === 'more') void contextMenu({ x: 0, y: 0, target: file, dir, isRoot: false })
    }}><Ellipsis /></button>
  </header>
}
