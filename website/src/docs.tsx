import { createRoot } from 'react-dom/client'
import { Account } from './account'
import { countVisit } from './analytics'
import { SiteFooter, SiteHeader } from './site/Chrome'
import '../../src/brand/favicon'
import './site/site.css'
import './styles/account.css'
import './styles/docs.css'

countVisit('docs')
// The text is in the page already, so it can be read without scripts. See scripts/siteDocs.ts.
const footer = document.getElementById('footer')!, root = footer.dataset.root as '../' | '../../'
createRoot(document.getElementById('header')!).render(<SiteHeader root={root} here="docs"><Account /></SiteHeader>)
createRoot(footer).render(<SiteFooter root={root} />)

// On a phone the list of pages would push the text off the screen.
const pages = document.querySelector<HTMLDetailsElement>('.docs-pages details')!, narrow = matchMedia('(max-width: 860px)')
const fold = () => { pages.open = !narrow.matches }
fold()
narrow.addEventListener('change', fold)

const copy = document.querySelector<HTMLButtonElement>('[data-copy]')!, label = copy.textContent
copy.addEventListener('click', async () => {
  // Safari only allows this right at the click, so the text follows as a promise.
  const text = fetch(copy.dataset.copy!).then(async (response) => {
    if (!response.ok) throw Error()
    return new Blob([await response.text()], { type: 'text/plain' })
  })
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])
    copy.textContent = '已复制'
  } catch { copy.textContent = '无法复制，请查看原文' }
  setTimeout(() => { copy.textContent = label }, 2000)
})
