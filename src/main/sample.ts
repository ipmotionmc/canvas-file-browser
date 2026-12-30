import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { SAMPLE_NAME, sampleFiles, type SampleLocale } from '@core/guide'

const locales = ['zh-CN', 'en', 'zh-TW'] as const
const MARK = join('.canvas', 'sample.json')
const there = (path: string) => fs.access(path).then(() => true, () => false)

/** A finished project to look around in before anything of one's own is there. An ordinary folder in the user's home:
 * asking for Documents would bring up a permission question of macOS first. What is already there is never touched. */
export async function sampleProject(media: string, home: string, wanted: unknown) {
  const locale: SampleLocale = locales.find(l => l === wanted) ?? 'zh-CN'
  const name = SAMPLE_NAME[locales.indexOf(locale)]
  for (let n = 1; n < 50; n++) {
    const path = join(home, n === 1 ? name : name + ' ' + n)
    if (await there(join(path, MARK))) return path
    if (await there(path)) continue
    // Complete before it has its name, so closing the app halfway leaves no half project.
    const draft = join(home, '.' + randomUUID() + '.bohu-sample')
    try {
      const { media: files, text, session } = sampleFiles(locale, Date.now(), randomUUID)
      const put = async (to: string, data: string | Uint8Array) => { await fs.mkdir(dirname(join(draft, to)), { recursive: true }); await fs.writeFile(join(draft, to), data) }
      for (const file of files) await put(file.path, await fs.readFile(join(media, file.from)))
      for (const file of text) await put(file.path, file.text)
      await put(join('.canvas', 'sessions', session.id + '.json'), JSON.stringify(session))
      await put(MARK, JSON.stringify({ version: 1 }))
      await fs.rename(draft, path)
      return path
    } catch (error) {
      await fs.rm(draft, { recursive: true, force: true })
      throw error
    }
  }
  throw Error('示例项目没有建成，请换一个文件夹')
}
