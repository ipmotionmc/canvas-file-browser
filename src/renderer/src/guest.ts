import { createDesktopApi } from '../../preload/api'
import { localTransport } from './sources/localTransport'
import { copyText } from './sources/webTools'

// Install the interface before any module looks for it. It is the usual one, but the client answers only what guestChannels names.
async function start() {
  const session = await fetch('/api/session').then(r => r.ok ? r.json() : null).catch(() => null)
  if (!session?.guest) return location.reload()
  if (location.hash) history.replaceState(null, '', '/')
  const small = matchMedia('(max-width: 690px)').matches && matchMedia('(pointer: coarse)').matches
  const transport = localTransport()
  // It goes on asking, so the page comes back by itself once this is shared again.
  transport.on('guest:over', () => window.dispatchEvent(new Event('bohu:over')))
  window.desktop = { ...createDesktopApi(transport, { platform: session.platform, shell: small ? 'phone' : 'browser', assets: '/api/asset/' }), copyText, open: async () => '' } as typeof window.desktop
  await import('./plugins/GuestPage')
}
void start()
