import { createDesktopApi } from '../../preload/api'
import { phoneAgent } from './sources/phoneAgent'
import { localTransport } from './sources/localTransport'
import { copyText } from './sources/webTools'

/** iOS lays its keyboard over the page and scrolls to the field. Give the application the part that stays visible. */
function followKeyboard() {
  const view = window.visualViewport
  if (!view) return
  const root = document.documentElement
  const fit = () => {
    if (view.scale > 1.01) return
    // Only while something can be typed into, a table in its own frame included. Right after a page was loaded or a
    // keyboard closed, Safari still tells the old height and never corrects it.
    // The page itself keeps its height under a keyboard. innerHeight does not on iOS.
    const field = document.activeElement
    const typing = !!field?.matches('input,textarea,select,iframe,[contenteditable=true]') && root.clientHeight - view.height > 120
    if (typing) root.style.setProperty('--phone-height', Math.round(view.height) + 'px')
    else root.style.removeProperty('--phone-height')
    // Safe areas are under the keyboard while it is up.
    root.toggleAttribute('data-keyboard', typing)
    if (scrollX || scrollY || view.offsetTop) scrollTo(0, 0)
  }
  const soon = () => { fit(); setTimeout(fit, 350) }
  view.addEventListener('resize', fit); view.addEventListener('scroll', fit)
  document.addEventListener('focusin', soon)
  // A button that takes the focus is pressed before anything moves, or the finger would miss it.
  document.addEventListener('focusout', () => { setTimeout(fit, 120); setTimeout(fit, 400) })
}

// Install the same API as the client before any module looks for it.
async function start() {
  const session = await fetch('/api/session').catch(() => null)
  if (!session?.ok) {
    document.getElementById('root')!.textContent = (await session?.json().catch(() => null))?.error ?? '无法连接本机服务'
    return
  }
  const { platform, phone } = await session.json()
  if (phone) { document.documentElement.dataset.shell = 'phone'; followKeyboard()
    // The code was scanned again into this very page.
    if (location.hash.startsWith('#pair=')) history.replaceState(history.state, '', '/')
    window.addEventListener('hashchange', () => { if (location.hash.startsWith('#pair=')) location.reload() })
  }
  const assets = '/api/asset/'
  const transport = localTransport()
  const api = createDesktopApi(transport, { platform, shell: phone ? 'phone' : 'browser', assets })
  window.desktop = {
    ...api,
    ...(phone && { agent: phoneAgent(api.agent, transport) }),
    copyText,
    open: async path => {
      const link = document.createElement('a')
      link.href = assets + 'local/' + encodeURIComponent(path)
      link.download = path.split(/[/\\]/).at(-1) ?? ''
      link.click()
      return ''
    },
  }
  await import('./main')
}
void start()
