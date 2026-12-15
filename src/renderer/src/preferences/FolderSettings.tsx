import { useRef, useState } from 'react'
import { Check, Folder, Info, Plus, RotateCcw, X } from 'lucide-react'
import { defaultHiddenFolders, folderName } from '@core/folderVisibility'
import { changePreferences, usePreferences } from './store'
import { useT } from './i18n'

export function FolderSettings() {
  const t = useT()
  const hidden = usePreferences((s) => s.settings.hiddenFolders)
  const custom = hidden.filter((name) => !defaultHiddenFolders.includes(name))
  const count = hidden.length - custom.length
  const field = useRef<HTMLInputElement>(null)
  const [input, edit] = useState('')
  const name = folderName(input)
  const error =
    input.trim() &&
    (!name
      ? t('请输入单个文件夹名称，不含路径或通配符。')
      : hidden.includes(name)
        ? t('这个文件夹已隐藏。')
        : '')
  const toggle = (value: string) =>
    changePreferences({
      hiddenFolders: hidden.includes(value) ? hidden.filter((item) => item !== value) : [...hidden, value],
    })
  return (
    <div className="folder-rules">
      <h3>{t('自定义隐藏文件夹')}</h3>
      <p>{t('所有项目按完整名称匹配，区分大小写。仅影响显示。')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!name || error) return
          toggle(name)
          edit('')
          field.current?.focus()
        }}
      >
        <Folder aria-hidden />
        <input
          ref={field}
          value={input}
          onChange={(e) => edit(e.target.value)}
          placeholder={t('文件夹名称，如 临时素材')}
          aria-label={t('文件夹名称')}
          aria-invalid={!!error}
          aria-describedby={error ? 'folder-error' : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <button disabled={!name || !!error}>
          <Plus />
          {t('添加')}
        </button>
      </form>
      {error && (
        <p id="folder-error" role="status">
          {error}
        </p>
      )}
      {custom.length > 0 && (
        <ul className="folder-custom">
          {custom.map((value) => (
            <li key={value}>
              <Folder aria-hidden />
              <bdi title={value}>{value}</bdi>
              <button onClick={() => toggle(value)} aria-label={t('移除') + ' ' + value}>
                <X />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="folder-heading">
        <h3 id="default-folders">{t('默认隐藏项')}</h3>
        <span>
          {count} / {defaultHiddenFolders.length}
        </span>
        <button
          disabled={count === defaultHiddenFolders.length}
          onClick={() => changePreferences({ hiddenFolders: [...defaultHiddenFolders, ...custom] })}
        >
          <RotateCcw />
          {t('恢复默认')}
        </button>
      </div>
      <div className="folder-options" role="group" aria-labelledby="default-folders">
        {defaultHiddenFolders.map((value) => (
          <label key={value}>
            <input type="checkbox" checked={hidden.includes(value)} onChange={() => toggle(value)} />
            <Check aria-hidden />
            <span>{value}</span>
          </label>
        ))}
      </div>
      <p className="folder-note">
        <Info aria-hidden />
        {t('取消勾选即可显示。以点开头的目录（含 .canvas）始终隐藏。')}
      </p>
    </div>
  )
}
