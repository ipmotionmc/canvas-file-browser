export const CHECK_INTERVAL_MINUTES = 30
export interface UpdateState {
  phase: 'development' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'full' | 'failed' | 'rollback'
  version: string
  next?: string
  progress?: number
  checkedAt?: number
  automatic: boolean
}
export type UpdateAction = 'check' | 'restart' | 'installer' | 'enable' | 'disable'
