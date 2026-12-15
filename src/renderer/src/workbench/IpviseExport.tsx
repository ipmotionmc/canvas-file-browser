import { useEffect, useState } from 'react'
import { FolderDown, X } from 'lucide-react'
import type { IpExport, IpProgress, IpScope } from '@core/ipviseRoute'
import type { Entry } from '@core/types'
import { useT } from '../preferences/i18n'
import { openProjectPath } from '../ui/ops'
import { useUi } from '../ui/store'

export function IpviseExport({ project, onRoot }: { project: string; onRoot: (entry: Entry) => void }) {
  const tr = useT()
  const [progress, setProgress] = useState<IpProgress>()
  const [originals, setOriginals] = useState(false)
  const collecting = progress?.collecting
  const status = collecting && {
    ready: '在网页节点上点击下载，确认后逐个收集',
    waiting: '请确认网页下载，或直接完成导出',
    receiving: '正在接收原件…',
    failed: '文件无效或过大，可重试或保留预览',
    outside: '请逐个下载导出范围内尚未收集的节点',
  }[collecting]
  const [result, setResult] = useState<IpExport>()
  const [error, setError] = useState('')
  const bridge = window.desktop.browser
  useEffect(() => bridge.onIpviseProgress(setProgress), [bridge])
  async function run(scope: IpScope) {
    setProgress({done:0,total:0})
    setError('')
    setResult(undefined)
    try {
      const next = await bridge.exportIpvise(project, scope, originals)
      if (next) setResult(next)
    } catch (reason) {
      const message = reason instanceof Error ? reason.message.split('Error: ').at(-1) : ''
      setError(tr(message || '导出失败'))
    } finally { setProgress(undefined) }
  }
  return <div className="ipvise-bar" role="status">
    {progress ? <>
      <span>{tr(status || '正在导出')} {progress.total > 0 && progress.done + ' / ' + progress.total}</span>
      {collecting && <button className="ipvise-primary" disabled={collecting === 'receiving'}
        onClick={() => bridge.finishIpvise()}>{tr('完成导出')}</button>}
      <button onClick={() => bridge.action({type:'stop'})}>{tr('取消')}</button>
    </> : result ? <>
      <span title={result.path}>{result.nodes} {tr('节点')} · {result.edges} {tr('连线')} · {result.originals} {tr('原件')} · {result.previews} {tr('预览')} · {result.notes} {tr('占位说明')} · {result.drafts} {tr('输入草稿')}
        {result.unresolved > 0 && ' · ' + result.unresolved + ' ' + tr('外部引用')}</span>
      <button className="ipvise-primary" onClick={async () => {
        if (await openProjectPath(result.path, onRoot)) useUi.getState().set({browser:'background', mode:'canvas', preview:null})
      }}>{tr('打开导出项目')}</button>
      <button aria-label={tr('关闭')} onClick={() => setResult(undefined)}><X size={14}/></button>
    </> : <>
      <span className={error ? 'ipvise-error' : ''}>{error || tr('导出已加载的布局、文本和预览。复制选区可保留分组和输入草稿。')}</span>
      <label><input type="checkbox" checked={originals} onChange={e => setOriginals(e.target.checked)}/>{tr('收集原件')}</label>
      <button onClick={() => void run('copied')}>{tr('导出已复制选区')}</button>
      <button className="ipvise-primary" onClick={() => void run('loaded')}><FolderDown size={14}/>{tr('导出画布')}</button>
    </>}
  </div>
}
