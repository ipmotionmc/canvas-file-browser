import { createDesktopApi } from '../../preload/api'
import { popupMenu } from './sources/cloud'
import { localTransport } from './sources/localTransport'

// Install the same API as the client before any module looks for it.
async function start() {
  const session = await fetch('/api/session').catch(() => null)
  if (!session?.ok) {
    document.getElementById('root')!.textContent = (await session?.json().catch(() => null))?.error ?? '无法连接本机服务'
    return
  }
  const { platform } = await session.json()
  const assets = '/api/asset/'
  window.desktop = {
    ...createDesktopApi(localTransport(), { platform, shell: 'browser', assets }),
    popupMenu,
    copyText: text => navigator.clipboard.writeText(text),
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
