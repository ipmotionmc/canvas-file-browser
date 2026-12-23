import { create } from 'zustand'
import type { BohuStatus } from '@core/bohuAccount'
import { loadAccounts } from '../usage/store'
import { useAgent } from '../agent/store'

interface State { status: BohuStatus | null; waiting: boolean; error: string }
/** The 唐伯虎 account this client is signed in with: the sidebar and Settings share it. */
export const useBohu = create<State>(() => ({ status: null, waiting: false, error: '' }))

const clean = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
// Codex's models, limits and connection all follow the account.
const changed = () => { void loadAccounts(true); void useAgent.getState().refreshInstallations('codex') }

let listening = false
export async function loadBohu(fresh = false) {
  const api = window.desktop.account
  if (!listening) { listening = true; api.onChanged((status) => useBohu.setState({ status })) }
  try { useBohu.setState({ status: await api.status(fresh) }) } catch { useBohu.setState({ status: { signedIn: false } }) }
}

/** Opens the website; the browser comes back once the user approved there. */
export async function browserLogin() {
  useBohu.setState({ waiting: true, error: '' })
  try { useBohu.setState({ status: await window.desktop.account.browserLogin() }); changed() }
  catch (error) { const message = clean(error); useBohu.setState({ error: /取消/.test(message) ? '' : message }) }
  finally { useBohu.setState({ waiting: false }) }
}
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
