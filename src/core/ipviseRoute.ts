export function ipviseProject(href: string) {
  try {
    const url = new URL(href)
    if (url.origin !== 'https://app.ipvise.ai' || url.username || url.password) return
    return /^\/project\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/?$/i.exec(url.pathname)?.[1]
  } catch { return }
}

export type IpScope = 'loaded' | 'copied'
export type IpExport = {
  path: string
  nodes: number
  edges: number
  originals: number
  previews: number
  notes: number
  drafts: number
  unresolved: number
}

export type IpProgress = {
  done: number
  total: number
  collecting?: 'ready' | 'waiting' | 'receiving' | 'failed' | 'outside'
}
