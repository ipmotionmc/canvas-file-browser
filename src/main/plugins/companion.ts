import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { atomicFile, shareSettings } from '../projectStorage'

const LIMIT = 256 * 1024
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'
const digest = (text: string) => createHash('sha256').update(text).digest('hex')

/**
 * What a plugin remembers about one file, kept in the hidden folder beside it: .canvas/plugins/<plugin>/<name>.json.
 * It goes along when the folder is copied, and the file itself never changes.
 */
export class Companion {
  constructor(private target: string, private plugin: string) {}
  private get home() { return dirname(this.target) }
  private file = (name: string) => join(this.home, '.canvas', 'plugins', this.plugin, name + '.json')

  /** Every level has to be a real folder, so a link cannot lead a write elsewhere. */
  private async folder(create: boolean) {
    let path = this.home
    for (const part of ['.canvas', 'plugins', this.plugin]) {
      path = join(path, part)
      if (create) await fs.mkdir(path, { mode: 0o700 }).catch((error) => { if (error.code !== 'EEXIST') throw error })
      if (!(await fs.lstat(path)).isDirectory()) throw Error('项目的隐藏目录不是文件夹')
    }
    return path
  }
  private async read(name: string): Promise<{ value: unknown; revision: string } | null> {
    try {
      await this.folder(false)
      const file = this.file(name), stat = await fs.lstat(file)
      if (!stat.isFile() || stat.size > LIMIT) return null
      const text = await fs.readFile(file, 'utf8')
      return { value: JSON.parse(text), revision: digest(text) }
    } catch (error) { if (missing(error) || error instanceof SyntaxError) return null; throw error }
  }
  get() { return this.read(basename(this.target)) }
  /** @param revision what was read before, or null when there was nothing */
  async set(value: unknown, revision?: string | null) {
    const text = JSON.stringify(value, null, 1), file = this.file(basename(this.target))
    if (text.length > LIMIT) throw Error('随文件保存的设置不能超过 256 KB')
    await this.folder(true)
    const old = await fs.readFile(file, 'utf8').catch((error) => { if (missing(error)) return null; throw error })
    if (revision !== undefined && (old === null ? revision !== null : digest(old) !== revision)) throw Error('设置已被别处修改，请重新读取')
    await atomicFile(file, text)
    // Sharing is a convenience. The settings are already saved when it fails.
    await shareSettings(this.home).catch(() => {})
    return { revision: digest(text) }
  }
  /** Settings here whose file is gone. It was probably renamed. */
  async lost() {
    try {
      const names = (await fs.readdir(await this.folder(false))).filter((n) => n.endsWith('.json') && !n.startsWith('.')).map((n) => n.slice(0, -5)), found = []
      for (const name of names.slice(0, 200)) if (await fs.lstat(join(this.home, name)).then(() => false, missing)) { const kept = await this.read(name); if (kept) found.push({ name, value: kept.value }) }
      return found
    } catch (error) { if (missing(error)) return []; throw error }
  }
  /** Takes over settings that lost() listed. */
  async adopt(name: string) {
    if (name !== basename(name) || name.startsWith('.') || !(await this.lost()).some((l) => l.name === name) || await this.get()) throw Error('没有可以接管的设置')
    await fs.rename(this.file(name), this.file(basename(this.target)))
    return this.get()
  }
}
