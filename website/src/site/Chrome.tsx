import { useEffect, type ReactNode } from 'react'
import { Download } from 'lucide-react'
import { PRODUCT_NAME } from '@core/brand'
import logo from '../../../src/brand/logo-cn.svg'

// The sections are drawn by script, so the browser cannot find a link's #section on its own. Once per page load:
// coming back from the player should not jump there again.
let landed = false

type Root = './' | '../' | '../../'
/** root is the site root relative to the page, so the site works in any folder. */
export function SiteHeader({ root, here, children }: { root: Root; here?: 'download' | 'account' | 'docs'; children?: ReactNode }) {
  const section = (id: string) => (root === './' ? '' : root) + '#' + id
  useEffect(() => {
    if (landed) return
    landed = true
    if (/^#[a-z-]+$/.test(location.hash)) document.querySelector(location.hash)?.scrollIntoView({ behavior: 'instant' })
  }, [])
  return (
    <header className="site-header">
      <a className="brand" href={root} aria-label={PRODUCT_NAME + '首页'}>
        <img width="108" height="34" src={logo} alt={PRODUCT_NAME} />
      </a>
      <nav aria-label="主导航">
        <a href={section('abilities')}>能做什么</a>
        <a href={section('works')}>创作回放</a>
        <a href={root + 'docs/'} aria-current={here === 'docs' ? 'page' : undefined}>文档</a>
        <a href={root + 'download/#changelog'}>更新日志</a>
      </nav>
      {here !== 'download' && <a className="cta small" href={root + 'download/'}><Download size={16} />下载</a>}
      {children}
    </header>
  )
}

export function SiteFooter({ root }: { root: Root }) {
  return (
    <footer className="site-footer">
      <strong>{PRODUCT_NAME}</strong>
      <span>在本地文件夹里，和 AI 一起创作</span>
      <nav aria-label="页脚">
        <a href={root + '#works'}>创作回放</a>
        <a href={root + 'docs/'}>文档</a>
        <a href={root + 'download/'}>下载客户端</a>
        <a href={root + 'download/#changelog'}>更新日志</a>
        <a href={root + 'account/'}>我的账户</a>
      </nav>
      <small>本站用 Google Analytics 统计访问和下载次数，不会提供你的账号信息。</small>
    </footer>
  )
}
