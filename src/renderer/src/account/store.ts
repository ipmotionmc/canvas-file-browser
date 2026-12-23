import { create } from 'zustand'
import type { BohuLogin, BohuStatus } from '@core/bohuAccount'
import { loadAccounts } from '../usage/store'
import { useAgent } from '../agent/store'

interface State { status: BohuStatus | null; waiting: boolean; error: string; link: BohuLogin | null; dialog: boolean }
/** The 唐伯虎 account this client is signed in with: the sidebar and Settings share it. */
export const useBohu = create<State>(() => ({ status: null, waiting: false, error: '', link: null, dialog: false }))

const clean = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
// Codex's models, limits and connection all follow the account.
const changed = () => { void loadAccounts(true); void useAgent.getState().refreshInstallations('codex') }

let listening = false
function listen() {
  if (listening) return
  listening = true
  window.desktop.account.onChanged((status) => useBohu.setState({ status }))
  window.desktop.account.onBrowser((link) => useBohu.setState({ link }))
}
export async function loadBohu(fresh = false) {
  const api = window.desktop.account
  listen()
  try { useBohu.setState({ status: await api.status(fresh) }) } catch { useBohu.setState({ status: { signedIn: false } }) }
}

/** Opens the website and says where that is; the browser comes back once the user approved there. */
export async function browserLogin() {
  if (useBohu.getState().waiting) return showLogin()
  listen()
  useBohu.setState({ waiting: true, error: '', link: null, dialog: true })
  try { useBohu.setState({ status: await window.desktop.account.browserLogin(), dialog: false }); changed() }
  // An error stays in the dialog, where the sign-in can start again.
  catch (error) { const message = clean(error); useBohu.setState(/取消/.test(message) ? { error: '', dialog: false } : { error: message, dialog: true }) }
  finally { useBohu.setState({ waiting: false, link: null }) }
}
export const showLogin = () => useBohu.setState({ dialog: true })
export const hideLogin = () => useBohu.setState({ dialog: false })
export const reopenLogin = () => void window.desktop.account.reopenLogin()
export const cancelLogin = () => void window.desktop.account.cancelLogin()

export async function passwordLogin(email: string, password: string) {
  useBohu.setState({ error: '' })
  try { useBohu.setState({ status: await window.desktop.account.login(email, password) }); changed() }
  catch (error) { useBohu.setState({ error: clean(error) }); throw error }
}

export async function logout() {
  useBohu.setState({ status: await window.desktop.account.logout() })
  changed()
}
