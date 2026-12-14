import { constants, promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { targetPage } from '@core/douyin'
import { statEntry } from '../localSource'

export type Source = NonNullable<ReturnType<typeof targetPage>>
export interface CaptureRow {
  key: string
  values: string[]
}

// Quote every field and neutralize spreadsheet formulas in page-supplied text.
function cell(raw: string) {
  const text = raw.replace(/\0/g, '')
  return '"' + (/^[\s\uFEFF]*[=+@-]/u.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
}

export function csvDocument(rows: string[][]) {
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

export function captureCsv(source: Source, rows: CaptureRow[], now = new Date()) {
  const header =
    source.kind === 'video'
      ? ['昵称', '评论', '发布信息', '点赞', '作品链接', '采集时间']
      : ['作品标题', '作品链接', '主页链接', '采集时间']
  const time = now.toISOString()
  return csvDocument([header, ...rows.map((row) => [...row.values, source.url, time])])
}

// Only filenames derived from validated IDs enter the filesystem. Publish with
// an exclusive link so partial transfers and collisions never replace a work.
export async function publishCapture(
  root: string,
  source: Source,
  content: string | { tempPath: string },
  check: () => void,
  research = false
) {
  const video = typeof content !== 'string'
  if (video) {
    const fd = await fs.open(content.tempPath, 'r')
    try {
      const header = Buffer.alloc(16)
      const { bytesRead } = await fd.read(header, 0, 16, 0)
      if (
        bytesRead < 16 ||
        header.toString('ascii', 4, 8) !== 'ftyp' ||
        (await fd.stat()).size > 300 * 1024 * 1024
      )
        throw Error('下载文件不是可识别的 MP4 或超出 300 MB')
    } finally {
      await fd.close()
    }
  }
  const canonical = await fs.realpath(root)
  const dir = join(
    canonical,
    research ? '评论调研' : source.kind === 'video' ? '抖音-' + source.id : '抖音作品清单'
  )
  check()
  await fs.mkdir(dir, { recursive: true })
  if ((await fs.realpath(dir)) !== dir || (await fs.lstat(dir)).isSymbolicLink())
    throw Error('采集目录不可使用符号链接')
  const temp = join(dir, '.capture-' + randomUUID())
  const label = research ? '评论样本' : video ? '视频' : source.kind === 'video' ? '评论' : '作品'
  const ext = video ? '.mp4' : '.csv'
  try {
    if (video) await fs.copyFile(content.tempPath, temp, constants.COPYFILE_EXCL)
    else await fs.writeFile(temp, content, { flag: 'wx', mode: 0o600 })
    for (let i = 1; i <= 999; i++) {
      const name = label + (i === 1 ? '' : ' (' + i + ')') + ext
      const path = join(dir, name)
      if ((await fs.realpath(dir)) !== dir) throw Error('采集目录已变更')
      check()
      try {
        await fs.link(temp, path)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw e
      }
      const entry = await statEntry(join(root, basename(dir), name))
      if (!entry) throw Error('采集文件无法读取')
      return entry
    }
    throw Error('同名文件过多，请先整理采集目录')
  } finally {
    await fs.unlink(temp).catch(() => {})
  }
}
