import { useState } from 'react'
import { Check, Folder, Plus, X } from 'lucide-react'
import { defaultHiddenFolders, folderName } from '@core/folderVisibility'
import { changePreferences, usePreferences } from './store'
import { useT } from './i18n'

export function FolderSettings() {
  const t = useT()
  const hidden = usePreferences(s => s.settings.hiddenFolders)
  const custom = hidden.filter(name => !defaultHiddenFolders.includes(name))
  const [input, edit] = useState('')
  const name = folderName(input)
  const error = input.trim() && (!name ? t('请输入单个文件夹名称，不含路径或通配符。')
    : hidden.includes(name) ? t('这个文件夹已隐藏。') : '')
  const toggle = (value: string) => changePreferences({
    hiddenFolders: hidden.includes(value) ? hidden.filter(item => item !== value) : [...hidden, value],
  })
  return <div className="folder-rules">
    <h3>{t('自定义隐藏文件夹')}</h3>
    <p>{t('按完整名称匹配所有项目中的同名文件夹，区分大小写。仅影响浏览显示。')}</p>
    <form onSubmit={e => {
      e.preventDefault()
      if (!name || error) return
      toggle(name)
      edit('')
    }}>
      <Folder size={16} aria-hidden />
      <input value={input} onChange={e => edit(e.target.value)} placeholder={t('文件夹名称，如 临时素材')}
        aria-label={t('文件夹名称')} aria-invalid={!!error} aria-describedby={error ? 'folder-error' : undefined}
        autoComplete="off" spellCheck={false} />
      <button disabled={!name || !!error}><Plus size={14} />{t('添加')}</button>
    </form>
    {error && <p id="folder-error" role="status">{error}</p>}
    <div className="folder-tags">
      {custom.map(value => <button key={value} onClick={() => toggle(value)} title={value}
        aria-label={t('移除') + ' ' + value}><span>{value}</span><X size={13} /></button>)}
    </div>
    <div className="folder-defaults">
      <h3>{t('默认隐藏项')}</h3>
      <button disabled={defaultHiddenFolders.every(value => hidden.includes(value))}
        onClick={() => changePreferences({ hiddenFolders: [...defaultHiddenFolders, ...custom] })}>
        {t('恢复默认勾选')}
      </button>
    </div>
    <div className="folder-tags">
      {defaultHiddenFolders.map(value => <button key={value} aria-pressed={hidden.includes(value)}
        onClick={() => toggle(value)}><Check size={13} />{value}</button>)}
    </div>
    <p>{t('取消勾选即可显示。以点开头的目录（含 .canvas）始终隐藏。')}</p>
  </div>
}
