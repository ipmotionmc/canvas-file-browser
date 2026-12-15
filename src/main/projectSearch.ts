import { LAYOUT_FILE } from '@core/directoryLayout'
import { readLayout } from './layoutRepository'
import { seedSuffix } from '@core/seed'
import { constants, promises as fs } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { searchDocuments, type Recipe } from '@core/projectSearch'
import type { SearchSource } from '@core/searchIndex'
import type { MediaService } from './media/service'
import { within } from './media/files'
import { statEntry } from './localSource'

// Don't follow a link into another project, even if it appears after listing.
// Directory search never asks for child counts, thumbnails or media bytes.
export function localSearch(root: string, media: Pick<MediaService, 'cards'>): SearchSource {
  async function check(path: string) {
    if (
      !within(root, path) ||
      relative(root, path)
        .split(sep)
        .some((n) => n.startsWith('.')) ||
      (await fs.realpath(path)) !== path
    )
      throw Error('搜索路径超出当前项目')
  }
  return {
    async *batches(path) {
      await check(path)
      let names = (await fs.readdir(path, { withFileTypes: true })).filter(
        (d) =>
          !d.name.startsWith('.') &&
          !['Thumbs.db', 'desktop.ini'].includes(d.name) &&
          (d.isFile() || d.isDirectory())
      )
      if (names.some((d) => d.name === LAYOUT_FILE) && (await readLayout(path)).document)
        names = names.filter((d) => d.name !== LAYOUT_FILE)
      // A paired result may be sorted far from its seed. Only those directories
      // require a whole-directory join. Otherwise allow cancellation between pages.
      const pairs = names.some((d) => d.name.toLowerCase().endsWith(seedSuffix))
      const entries = []
      for (let start = 0; start < names.length; start += 32) {
        const batch = await Promise.all(
          names.slice(start, start + 32).map((d) => statEntry(join(path, d.name), false))
        )
        for (const e of batch) if (e) entries.push(e)
        if ((!pairs && entries.length >= 256) || start + 32 >= names.length) {
          const recipes = new Map<string, Recipe[]>()
          yield searchDocuments(await media.cards(root, entries, recipes), recipes)
          entries.length = 0
        }
      }
    },
    async read(entry, bytes) {
      await check(entry.path)
      const file = await fs.open(entry.path, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const stat = await file.stat()
        if (
          !stat.isFile() ||
          stat.dev + '-' + stat.ino !== entry.id ||
          stat.mtimeMs !== entry.mtime ||
          stat.size !== entry.size
        )
          throw Error('文件已更改')
        const buffer = Buffer.alloc(Math.min(bytes, entry.size))
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
        return buffer.toString('utf8', 0, bytesRead)
      } finally {
        await file.close()
      }
    },
  }
}
