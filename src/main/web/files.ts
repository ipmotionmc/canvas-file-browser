import { constants, promises as fs } from 'node:fs'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
import { pathWithin } from '../pathWithin'

/** A name from the web, safe on every system. */
export function safeName(value: string, fallback = '下载') {
  const name = value.normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f\x7f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '')
  const ext = extname(name).slice(0, 12)
  const base = Array.from(name.slice(0, name.length - extname(name).length)).slice(0, 80).join('').trim()
  return (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base) ? '_' + base : base || fallback) + ext
}

/** Keep a finished file in the project without replacing anything. */
export async function placeFile(root: string, folder: string, name: string, content: Buffer | { path: string }) {
  const canonical = await fs.realpath(root)
  const dir = resolve(canonical, folder)
  if (isAbsolute(folder) || !pathWithin(canonical, dir)) throw Error('保存位置需要在当前项目内')
  await fs.mkdir(dir, { recursive: true })
  if (!pathWithin(canonical, await fs.realpath(dir))) throw Error('保存位置需要在当前项目内')
  const safe = safeName(name), ext = extname(safe), base = safe.slice(0, safe.length - ext.length)
  for (let i = 1; i <= 999; i++) {
    const file = base + (i === 1 ? '' : ' (' + i + ')') + ext, path = join(dir, file)
    try {
      if (Buffer.isBuffer(content)) await fs.writeFile(path, content, { flag: 'wx' })
      else await fs.copyFile(content.path, path, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
      return { path: join(root, relative(canonical, path)), name: file }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw Error('同名文件过多，请先整理下载目录')
}

/** Files the agent hands to a page. They come from the project it works in. */
export async function uploadFiles(root: string, files: string[]) {
  const canonical = await fs.realpath(root)
  return Promise.all(files.map(async file => {
    const path = await fs.realpath(resolve(canonical, file)).catch(() => { throw Error('找不到文件 ' + file) })
    if (!pathWithin(canonical, path)) throw Error('只能上传当前项目里的文件：' + file)
    if (!(await fs.stat(path)).isFile()) throw Error('不是文件：' + file)
    return path
  }))
}
