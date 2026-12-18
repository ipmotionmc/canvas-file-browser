import { useT } from '../preferences/i18n'
import { useState } from 'react'
import { engine } from '../App'
import { useUi } from './store'
import { Icon } from './Icon'

export function GalleryButton({ path }: { path?: string }) {
  const tr = useT()
  const mode = useUi(s => s.layoutEdit)
  const [preparing, setPreparing] = useState(false)
  return <button type="button" className="gallery-button" disabled={!path || !mode.active || mode.busy || preparing}
    title="按图片比例统一预览大小并重新排列，可撤销；文件夹保持原位" onClick={() => {
      if (!path) return
      setPreparing(true)
      void engine?.galleryFolder(path).finally(() => setPreparing(false))
    }}><Icon name="gallery" size={15} /><span>{preparing ? tr('排列中…') : tr('排列为图片墙')}</span></button>
}
