import type { Locale } from './preferences'
import { contrast, resolveSkin, type Appearance } from './skins'

/**
 * What a plugin page is told about the application around it. This is the only channel for it: a new skin changes
 * the values here and the sheet below, never a plugin. Fields and tokens are added over time and none is taken away,
 * so pages ignore what they do not know.
 */
export interface HostLook {
  theme: 'light' | 'dark'
  locale: Locale
  /** Which skin the values come from. For special cases only, the tokens already say what it looks like. */
  skin: string
  motion: 'full' | 'reduce'
  tokens: Record<LookToken, string>
}
/** Names are what they are for, not what they look like, so a skin can give any of them another value. */
export const lookTokens = {
  bg: '页面背景', panel: '卡片和面板背景', inset: '输入框、标签等凹下的底色', hover: '悬停时的底色',
  text: '正文', muted: '次要文字', line: '边框和分隔线',
  accent: '强调色，用于主要按钮和选中', 'on-accent': '强调色上的文字', danger: '错误和删除',
  radius: '卡片圆角', 'radius-small': '按钮和输入框圆角', shadow: '浮层阴影',
  font: '界面字体', 'font-mono': '等宽字体', 'text-size': '正文字号，跟随用户的设置',
} as const
export type LookToken = keyof typeof lookTokens
export interface LookSource { settings: Partial<Appearance> & { textSize?: number }; locale: Locale; reduce?: boolean; font?: string; mono?: string }
/** The one place where the application's appearance becomes what pages are told. */
export function hostLook({ settings, locale, reduce, font, mono }: LookSource, dark: boolean): HostLook {
  const { id, ui } = resolveSkin(settings, dark)
  return { theme: dark ? 'dark' : 'light', locale, skin: id, motion: reduce ? 'reduce' : 'full', tokens: {
    bg: ui.sidebar, panel: ui.panel, inset: ui.inset, hover: ui.hover, text: ui.ink, muted: ui.muted, line: ui.line, accent: ui.accent,
    'on-accent': contrast('#ffffff', ui.accent) >= contrast('#14201c', ui.accent) ? '#ffffff' : '#14201c', danger: dark ? '#e58a63' : '#b4491f',
    radius: '14px', 'radius-small': '9px', shadow: dark ? '0 10px 34px #0007' : '0 10px 34px #25395c1f',
    font: font || 'system-ui, sans-serif', 'font-mono': mono || 'ui-monospace, Menlo, Consolas, monospace', 'text-size': (settings.textSize ?? 14) + 'px',
  } }
}
/** Pages had these before there was more. They stay stronger than the page's own values, the rest gives way to them. */
export const firstTokens: readonly LookToken[] = ['bg', 'panel', 'text', 'muted', 'line', 'accent', 'danger']

/** What a plugin says about itself, in the language of the interface. */
export function localized(manifest: { name: string; description?: string; locales?: Partial<Record<Locale, { name?: string; description?: string }>> }, locale: Locale) {
  const own = manifest.locales?.[locale]
  return { name: own?.name ?? manifest.name, description: own?.description ?? manifest.description }
}

/** Served to pages that ask for it as bohu.css. Plain elements look like the application, and only tokens are used. */
export const pageSheet = `:where(*) { box-sizing: border-box; }
:where(html) { background: var(--bg); color: var(--text); font: var(--text-size)/1.6 var(--font); -webkit-text-size-adjust: 100%; }
:where(body) { margin: 0; }
:where(h1) { margin: 0; font-size: 1.45em; line-height: 1.35; font-weight: 600; }
:where(h2) { margin: 0; font-size: 1.15em; line-height: 1.4; font-weight: 600; }
:where(p) { margin: 0; }
:where(small) { font-size: .86em; color: var(--muted); }
:where(a) { color: var(--accent); }
:where(code, pre) { font-family: var(--font-mono); font-size: .92em; }
:where(hr) { border: 0; border-top: 1px solid var(--line); }
:where(button, input, select, textarea) { font: inherit; color: inherit; }
:where(button) { min-height: 36px; padding: 0 14px; border: 1px solid var(--line); border-radius: var(--radius-small); background: var(--panel); cursor: pointer; }
:where(button:hover:not(:disabled)) { background: var(--hover); }
:where(button:disabled) { opacity: .5; cursor: default; }
:where(button.primary) { border-color: transparent; background: var(--accent); color: var(--on-accent); }
:where(button.primary:hover:not(:disabled)) { background: var(--accent); filter: brightness(1.08); }
:where(button.danger) { color: var(--danger); }
:where(input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file]), select, textarea) { min-height: 36px; padding: 6px 11px; border: 1px solid var(--line); border-radius: var(--radius-small); background: var(--inset); }
:where(input[type=checkbox], input[type=radio], input[type=range], progress) { accent-color: var(--accent); }
:where(::placeholder) { color: var(--muted); }
:where(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
:where(table) { width: 100%; border-collapse: collapse; }
:where(th, td) { padding: 9px 12px 9px 0; border-bottom: 1px solid var(--line); text-align: left; }
:where(th) { color: var(--muted); font-size: .9em; font-weight: 500; }
:where(.card) { padding: 16px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); }
@media (pointer: coarse) { :where(button, input, select, textarea) { min-height: 44px; font-size: max(16px, 1em); } }
:root[data-motion=reduce] *, :root[data-motion=reduce] ::before, :root[data-motion=reduce] ::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
`
