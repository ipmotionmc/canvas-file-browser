import { clipboard, ClipboardItem } from 'electron'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FileClipboard } from './fileOperations'

// Unknown native formats are surfaced under this exact wrapper by Electron 44.
// Use it on both sides so a cut marker survives a system pasteboard round trip.
const TOKEN = 'electron application/osclipboard;format="org.canvas-file-browser.operation"'
async function textOf(item: Electron.ClipboardItem, type: string) {
  const value = await item.getType(type)
  return 'text' in value ? value.text() : ''
}
export const fileClipboard: FileClipboard = {
  async read() {
    const items = await clipboard.read(), paths: string[] = []
    let token: string | null = null
    for (const item of items) {
      if (item.types.includes(TOKEN)) token = await textOf(item, TOKEN)
      if (!item.types.includes('text/uri-list')) continue
      const text = await textOf(item, 'text/uri-list')
      for (const uri of text.split(/\r?\n/)) {
        if (!uri.startsWith('file://')) continue
        try { paths.push(fileURLToPath(uri)) } catch { /* Ignore non-local or malformed clipboard URLs. */ }
      }
    }
    return { paths, token }
  },
  async write(paths, token) {
    await clipboard.write([new ClipboardItem({
      'text/uri-list': paths.map(p => pathToFileURL(p).href).join('\r\n'),
      [TOKEN]: token,
    })])
  },
  async clear(token) {
    if ((await this.read()).token === token) clipboard.clear()
  },
}
