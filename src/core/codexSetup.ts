export type SetupAction = 'inspect' | 'login' | 'test'
export interface CodexSetup {
  status: 'missing' | 'broken' | 'signedOut' | 'signedIn' | 'loginFailed' | 'unavailable' | 'limited' | 'model' | 'ready'
  version?: string
  account?: string
}
