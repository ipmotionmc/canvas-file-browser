import type { DirectoryChunk } from '@core/cloud'
import type { Entry } from '@core/types'

// Streaming decoding keeps multibyte file names intact across network chunks.
export async function readDirectoryStream(body: ReadableStream<Uint8Array>, first?: (items: Entry[]) => void) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const entries: Entry[] = []
  let pending = '', done = false, total: number | undefined
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      const lines = (pending + decoder.decode(chunk.value, { stream: true })).split('\n')
      pending = lines.pop()!
      for (const line of lines) {
        const page: DirectoryChunk = JSON.parse(line)
        if (page.stale) return null
        total ??= page.total
        if (done || page.total !== total) throw Error('目录数据不一致')
        const items = page.items.map((item): Entry => {
          if (!Array.isArray(item)) return item
          const [id, name, mtime, size, fileType] = item
          return { id, name, mtime, size, fileType, kind: 'file', path: page.path + '/' + name }
        })
        if (!entries.length && page.more) first?.(items)
        entries.push(...items)
        done = !page.more
      }
    }
    if (pending || decoder.decode() || !done || entries.length !== total) throw Error('目录读取中断')
    return entries
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function listCloud(path: string, first?: (items: Entry[]) => void, signal?: AbortSignal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch('/api/listStream', {
      signal, method: 'POST', headers: { 'X-Workspace': '1' }, body: JSON.stringify([path]),
    })
    // A rolling update may serve new assets before the API has restarted.
    if (response.status === 404) break
    if (response.status === 401) location.reload()
    if (!response.ok || !response.body) throw Error('无法读取目录')
    const items = await readDirectoryStream(response.body, first)
    if (items) return items
  }
  // A continuously changing directory needs a single synchronous snapshot.
  const response = await fetch('/api/list', {
    signal, method: 'POST', headers: { 'X-Workspace': '1' }, body: JSON.stringify([path]),
  })
  if (!response.ok) throw Error('无法读取目录')
  return await response.json() as Entry[]
}
