import { dialog, shell } from 'electron'
import { promises as fs } from 'node:fs'
import { join, basename, extname, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Registry } from '../host'
import { pathWithin } from './files'
import type { AgentService } from './service'

/** System dialogs, Finder and external links. The browser edition hides these actions. */
export function registerNativeAgentIpc({ handle }: Registry, service: AgentService, currentRoot: () => string | null) {
  handle('agent:pickImages', async (_, cwd: string) => {
    const canonical = await fs.realpath(cwd), root = currentRoot()
    if (!root || (!pathWithin(await fs.realpath(root), canonical) && !service.snapshot().sessions.some(s => s.cwd === canonical))) throw new Error('工作目录无效')
    const picked = await dialog.showOpenDialog({ title:'添加给 Agent 的参考图片', properties:['openFile','multiSelections'], filters:[{name:'图片',extensions:['png','jpg','jpeg','webp','gif']}] })
    if (picked.canceled) return []
    if (picked.filePaths.length > 12) throw new Error('一次最多添加 12 张参考图片')
    const result = []
    for (const original of picked.filePaths) {
      let path = await fs.realpath(original)
      if (!['.png','.jpg','.jpeg','.webp','.gif'].includes(extname(path).toLowerCase()) || (await fs.stat(path)).size > 12 * 1024 * 1024) throw new Error('请选择 12 MB 以内的图片')
      if (!pathWithin(canonical,path)) {
        const directory = join(canonical,'attachments'); await fs.mkdir(directory,{recursive:true})
        const target = join(directory,randomUUID().slice(0,8) + '-' + basename(path))
        await fs.copyFile(path,target,1); path = target
      }
      result.push({ path, name:basename(path), kind:'file' as const })
    }
    return result
  })
  handle('agent:openDirectory', async (_, target: { project: string } | { sessionId: string }) => {
    const folder = 'sessionId' in target ? service.workingDirectory(target.sessionId) : target.project
    if (!isAbsolute(folder)) throw new Error('目录无效')
    const path = await fs.realpath(folder)
    if (!(await fs.stat(path)).isDirectory() || /\.app$/i.test(path)) throw new Error('目录无效')
    const error = await shell.openPath(path)
    if (error) throw new Error(error)
  })
  handle('agent:revealSession', async (_, id:string) => {
    shell.showItemInFolder(await service.sessionFile(id))
  })
  handle('agent:installGuide', () => shell.openExternal('https://developers.openai.com/codex/cli/'))
}
