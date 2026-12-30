import { useRef, useState, type CSSProperties } from 'react'
import { Check, Download, RotateCcw, Trash2, Upload } from 'lucide-react'
import { builtins, decodeSkin, encodeSkin, hexColor, maxSkins, type Skin } from '@core/skins'
import { useT } from './i18n'
import { confirmed } from '../ui/confirm'
import { changePreferences, usePreferences } from './store'

const accents = ['#14806a', '#3777ea', '#8b68de', '#c85177', '#bf7036']
const backgrounds = ['#ffffff', '#f4f6fa', '#f5efe4', '#262b33', '#11141b']

function ColorRow({ field }: { field: 'accentColor' | 'canvasColor' }) {
  const t = useT()
  const { settings, palette } = usePreferences()
  const canvas = field === 'canvasColor'
  const label = t(canvas ? '画布背景' : '强调色')
  const value = canvas ? palette.board.background : palette.ui.brand
  const update = (color: string | null) => changePreferences({ [field]: color })
  const reset = t('跟随主题')
  return (
    <div className="skin-color" role="group" aria-label={label} data-field={field}>
      <span>{label}</span>
      <div className="skin-swatches">
        {(canvas ? backgrounds : accents).map((color) => (
          <button
            key={color}
            title={color}
            aria-label={label + ' ' + color}
            aria-pressed={settings[field] === color}
            style={{ backgroundColor: color }}
            onClick={() => update(color)}
          />
        ))}
      </div>
      <div className="skin-hex">
        <label style={{ backgroundColor: value }}>
          <input type="color" value={value} aria-label={label} onChange={(e) => update(e.target.value)} />
        </label>
        <input
          key={value}
          type="text"
          aria-label={label + ' HEX'}
          spellCheck={false}
          defaultValue={value}
          maxLength={7}
          pattern="#?[a-fA-F0-9]{6}"
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              e.preventDefault()
              e.currentTarget.value = value
              e.currentTarget.blur()
            }
          }}
          onBlur={(e) => {
            const raw = e.target.value.trim()
            const color = hexColor(raw.startsWith('#') ? raw : '#' + raw)
            if (color && color !== value) update(color)
            else e.target.value = value
          }}
        />
      </div>
      <button
        className="skin-reset"
        title={reset}
        aria-label={label + ' · ' + reset}
        disabled={!settings[field]}
        onClick={() => update(null)}
      >
        <RotateCcw />
      </button>
    </div>
  )
}

export function CanvasColor() {
  return <>
    <ColorRow field="canvasColor" />
    <CanvasPreview />
  </>
}

/**
 * The canvas as it will look, drawn from the same colours the canvas uses: the background and its dots,
 * a folder, a picture, a document and a selected video. The settings window covers the real one.
 */
export function CanvasPreview() {
  const t = useT()
  const { palette, settings } = usePreferences()
  const b = palette.board
  const style = {
    '--cp-bg': b.background, '--cp-dot': b.dot, '--cp-paper': b.paper, '--cp-border': b.border, '--cp-title': b.title,
    '--cp-secondary': b.secondary, '--cp-body': b.body, '--cp-line': b.line, '--cp-folder': b.folder, '--cp-folder-end': b.folderEnd,
    '--cp-focus': b.focus, '--cp-on-focus': b.onFocus, '--cp-active': b.active,
  } as CSSProperties
  return (
    <div className="canvas-preview" style={style} data-grid={settings.grid || undefined} role="img" aria-label={t('画布预览')}>
      <div className="cp-folder"><b>{t('素材')}</b><span /><span /><span /></div>
      <figure className="cp-picture"><i /><figcaption>{t('封面.png')}</figcaption></figure>
      <div className="cp-doc"><b>{t('脚本.md')}</b><span /><span /><span /></div>
      <figure className="cp-video" data-selected><i><s /></i><figcaption>{t('成片.mp4')}</figcaption></figure>
    </div>
  )
}

type Choice = Skin & { id: string }

export function AppearanceSettings() {
  const t = useT()
  const { settings, palette, dark } = usePreferences()
  const fileInput = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const follow = settings.theme === 'system'
  const choices: Choice[] = [...builtins, ...settings.customSkins]
  const label = (skin: Choice) => (skin.id.startsWith('local-') ? skin.name : t(skin.name))
  function select(skin: Choice, imported?: Choice[]) {
    setError('')
    changePreferences({
      theme: skin.dark ? 'dark' : 'light',
      [skin.dark ? 'darkSkin' : 'lightSkin']: skin.id,
      ...(imported && { customSkins: imported, accentColor: null, canvasColor: null }),
    })
  }
  async function load(file: File) {
    const skin = file.size <= 16384 && decodeSkin(await file.text().catch(() => ''))
    if (!skin) return setError('无法读取主题，请选择有效的主题文件')
    const { customSkins } = usePreferences.getState().settings
    const same = customSkins.find(({ id, ...item }) => JSON.stringify(item) === JSON.stringify(skin))
    if (same) return select(same, customSkins)
    if (customSkins.length >= maxSkins) return setError('自定义主题已满，请先移除一个')
    const id = 'local-' + crypto.getRandomValues(new Uint32Array(3)).join('-')
    const next = { ...skin, id }
    select(next, [...customSkins, next])
  }
  function save() {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([encodeSkin(settings, dark)], { type: 'application/json' }))
    link.download = 'canvas.skin.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  }
  return (
    <>
      <div className="skin-heading">
        <h3>{t('主题')}</h3>
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (file) void load(file)
          }}
        />
        <button onClick={() => fileInput.current?.click()} title={t('导入并应用主题配色')}>
          <Upload />
          {t('导入')}
        </button>
        <button onClick={save} title={t('导出当前主题')}>
          <Download />
          {t('导出')}
        </button>
      </div>
      {error && <p role="alert">{t(error)}</p>}
      <div className="skin-gallery" role="group" aria-label={t('主题')}>
        {choices.map((skin) => {
          const active = palette.id === skin.id
          const name = label(skin)
          return (
            <button
              key={skin.id}
              data-skin-id={skin.id}
              title={name}
              aria-pressed={active}
              onClick={() => select(skin)}
            >
              <SkinPreview skin={skin} />
              <span className="skin-label">{name}</span>
              {active && <Check />}
            </button>
          )
        })}
      </div>
      {palette.id.startsWith('local-') && (
        <button
          className="skin-remove"
          onClick={async () => {
            if (await confirmed({ title: t('移除当前自定义主题？'), action: t('移除') })) {
              setError('')
              changePreferences({ customSkins: settings.customSkins.filter((s) => s.id !== palette.id) })
            }
          }}
        >
          <Trash2 />
          {t('移除主题')}
        </button>
      )}
      <label className="pref-row skin-follow">
        <span>
          {t('跟随系统')}
          <small>
            {[settings.lightSkin, settings.darkSkin]
              .map((id) => label(choices.find((s) => s.id === id)!))
              .join(' / ')}
          </small>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={follow}
          onChange={(e) =>
            changePreferences({ theme: e.target.checked ? 'system' : dark ? 'dark' : 'light' })
          }
        />
      </label>
      <ColorRow field="accentColor" />
      <CanvasColor />
      <div className="skin-divider">
        <button
          onClick={() =>
            changePreferences({
              theme: 'system',
              lightSkin: 'jade',
              darkSkin: 'graphite',
              accentColor: null,
              canvasColor: null,
            })
          }
        >
          {t('恢复默认外观')}
        </button>
      </div>
    </>
  )
}

export function SkinPreview({ skin }: { skin: Skin }) {
  return (
    <span
      aria-hidden="true"
      className="skin-preview"
      style={
        {
          '--sample-side': skin.sidebar,
          '--sample-panel': skin.panel,
          '--sample-canvas': skin.canvas,
          '--sample-ink': skin.dark ? '#fff' : '#172235',
          '--sample-accent': skin.accent,
        } as CSSProperties
      }
    >
      <i />
      <i />
      <i />
    </span>
  )
}
