export interface HistoryItem {
  id: string
  title: string
  started: number
  duration: number
  operations: number
  messages: number
  generations: number
  incomplete: boolean
}

export interface ProjectHistory {
  project: string
  enabled: boolean
  items: HistoryItem[]
  bytes: number
  warning?: string
}
