import type { Entry } from './types'

export type CaptureKind = 'works' | 'comments' | 'download'
export type CaptureRequest = {
  kind: CaptureKind | 'research'
  limit?: number
  workLimit?: number
  url?: string
}
export const defaultWorkLimit = 3
export const maxWorks = 10
export interface CaptureResult {
  file: Entry
  count: number
  source: string
  note: string
}
export type CaptureProgress = CaptureRequest & {
  message: string
  busy: boolean
  result?: CaptureResult
  error?: boolean
}

export const douyinHome = 'https://www.douyin.com/'
export function douyinAddress(value: string) {
  try {
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !['www.douyin.com', 'douyin.com', 'v.douyin.com', 'www.iesdouyin.com'].includes(url.hostname)
    )
      return null
    return url
  } catch {
    return null
  }
}

export function shareAddress(input: string) {
  const raw = input.match(/https:\/\/[^\s，。！？【】「」"'<>]+/i)?.[0]
  return raw ? douyinAddress(raw)?.href : undefined
}

export function targetPage(value: string) {
  const u = douyinAddress(value)
  if (!u || !['www.douyin.com', 'douyin.com'].includes(u.hostname)) return null
  const id = u.searchParams.get('modal_id') || u.pathname.match(/^\/video\/(\d+)\/?$/)?.[1]
  if (id && /^\d{6,24}$/.test(id)) return { kind: 'video' as const, id, url: douyinHome + 'video/' + id }
  const author = u.pathname.match(/^\/user\/([\w-]{3,200})\/?$/)?.[1]
  return author ? { kind: 'profile' as const, id: author, url: douyinHome + 'user/' + author } : null
}
