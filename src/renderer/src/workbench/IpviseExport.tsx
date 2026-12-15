import { useEffect, useState } from 'react'
import { FolderDown, X } from 'lucide-react'
import type { IpExport, IpScope } from '@core/ipviseRoute'
import type { Entry } from '@core/types'
import { useT } from '../preferences/i18n'
import { openProjectPath } from '../ui/ops'
import { useUi } from '../ui/store'

export function IpviseExport({ project, onRoot }: { project: string; onRoot: (entry: Entry) => void }) {
  const tr = useT()
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState<IpExport>()
  const [error, setError] = useState('')
  const bridge = window.desktop.browser
  useEffect(() => bridge.onIpviseProgress(({done,total}) => setProgress(done + ' / ' + total)), [bridge])
  async function run(scope: IpScope) {
    setProgress('…')
    setError('')
    setResult(undefined)
    try {
      const next = await bridge.exportIpvise(project, scope)
      if (next) setResult(next)
    } catch (reason) {
      const message = reason instanceof Error ? reason.message.split('Error: ').at(-1) : ''
      setError(tr(message || '导出失败'))
    } finally { setProgress('') }
  }
  return <div className="ipvise-bar" role="status">
    {progress ? <>
      <span>{tr('正在导出')} {progress}</span>
      <button onClick={() => bridge.action({type:'stop'})}>{tr('取消')}</button>
    </> : result ? <>
      <span title={result.path}>{result.nodes} {tr('节点')} · {result.edges} {tr('连线')} · {result.previews} {tr('预览')} · {result.notes} {tr('占位说明')} · {result.drafts} {tr('输入草稿')}
        {result.unresolved > 0 && ' · ' + result.unresolved + ' ' + tr('外部引用')}</span>
      <button className="ipvise-primary" onClick={async () => {
        if (await openProjectPath(result.path, onRoot)) useUi.getState().set({browser:'background', mode:'canvas', preview:null})
      }}>{tr('打开导出项目')}</button>
      <button aria-label={tr('关闭')} onClick={() => setResult(undefined)}><X size={14}/></button>
    </> : <>
      <span className={error ? 'ipvise-error' : ''}>{error || tr('仅含已加载的布局、文本和可读预览，不含原件。复制选区可保留分组和输入草稿。')}</span>
      <button onClick={() => void run('copied')}>{tr('导出已复制选区')}</button>
      <button className="ipvise-primary" onClick={() => void run('loaded')}><FolderDown size={14}/>{tr('导出画布')}</button>
    </>}
  </div>
}
