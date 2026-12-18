import type { WebTask } from '../web/navigation'
import type {BrowserTask} from '../douyin/agent'
import { app, BrowserWindow, ipcMain, dialog, shell, type IpcMainInvokeEvent } from 'electron'
import type { ApprovalMode, AgentAnswer, AgentProvider, AgentSendInput, AgentModelRetry } from '@core/agent'
import { promises as fs } from 'node:fs'
import { join, basename, extname, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathWithin, referenceFiles } from './files'
import { checkSetup } from './setup'
import type { SetupAction } from '@core/codexSetup'
import { checkCodexAccount } from './codexAccount'
import { AgentService } from './service'
import type {MediaService} from '../media/service'
import {registerSeedIpc} from '../media/ipc'

export async function registerAgentIpc(currentRoot: () => string | null, media:MediaService, browser?:BrowserTask, web?:WebTask) {
  const service = new AgentService({ directory: app.getPath('userData'), currentRoot, media, browser, web, emit: event => {
    for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed()) window.webContents.send('agent:event', event)
  } })
  await service.initialize()
  const trusted = (event: IpcMainInvokeEvent) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Agent 仅接受客户端主界面的请求')
    const url = event.sender.getURL(), dev = process.env.ELECTRON_RENDERER_URL
    if (!(dev ? new URL(url).origin === new URL(dev).origin : url.startsWith('file://'))) throw new Error('Agent 请求来源无效')
  }
  registerSeedIpc(media,currentRoot,trusted, (id, cwd) => service.snapshot().sessions.some(s => s.id === id && s.cwd === cwd))
  ipcMain.handle('agent:referenceFiles', async (event, cwd: string) => {
    trusted(event)
    const root = currentRoot()
    if (!root || !cwd) throw new Error('工作目录无效')
    const result = await referenceFiles(root, cwd)
    if (root !== currentRoot()) throw new Error('工作目录已切换')
    return result
  })
  ipcMain.handle('agent:pickImages', async (event, cwd: string) => {
    trusted(event)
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
  ipcMain.handle('agent:openDirectory', async (event, target: { project: string } | { sessionId: string }) => {
    trusted(event)
    const folder = 'sessionId' in target ? service.workingDirectory(target.sessionId) : target.project
    if (!isAbsolute(folder)) throw new Error('目录无效')
    const path = await fs.realpath(folder)
    if (!(await fs.stat(path)).isDirectory() || /\.app$/i.test(path)) throw new Error('目录无效')
    const error = await shell.openPath(path)
    if (error) throw new Error(error)
  })
  ipcMain.handle('agent:revealSession', async (event,id:string) => {
    trusted(event)
    shell.showItemInFolder(await service.sessionFile(id))
  })
  ipcMain.handle('agent:snapshot', event => { trusted(event); return service.snapshot() })
  const checked = join(app.getPath('userData'), 'codex-verified')
  service.verifiedTransport = await fs.access(checked).then(() => true, () => false)
  const probes = new Map<number, AbortController>()
  app.on('before-quit', () => { for (const probe of probes.values()) probe.abort() })
  ipcMain.handle('agent:setup', async (event, action: SetupAction) => {
    trusted(event)
    if (!['inspect', 'login', 'test'].includes(action)) throw Error('Invalid setup action')
    const { sender } = event
    const id = sender.id
    if (probes.has(id)) throw Error('Already checking')
    const controller = new AbortController()
    const cancel = () => controller.abort()
    probes.set(id, controller)
    sender.once('destroyed', cancel)
    try {
      const cli = (await service.detect()).find(item => item.provider === 'codex')
      const result = await checkSetup(cli, action, url => shell.openExternal(url), controller.signal)
      if (result.status === 'ready') {
        service.verifiedTransport = true
        await fs.writeFile(checked, '1', { mode: 0o600 }).catch(() => {})
      }
      return result
    } finally {
      sender.removeListener('destroyed', cancel)
      probes.delete(id)
    }
  })
  ipcMain.handle('agent:cancelSetup', event => { trusted(event); probes.get(event.sender.id)?.abort() })
  ipcMain.handle('agent:installGuide', event => {
    trusted(event)
    return shell.openExternal('https://developers.openai.com/codex/cli/')
  })
  ipcMain.handle('agent:detect', async (event, provider?: AgentProvider) => {
    trusted(event)
    const installations = await service.detect()
    const cli = installations.find(item => item.provider === 'codex' && item.available)
    if (provider !== 'codex' || !cli?.executable) return installations
    const accountLabel = await checkCodexAccount(cli.executable)
    return installations.map(item => item === cli ? { ...item, accountLabel } : item)
  })
  ipcMain.handle('agent:create', (event, provider: AgentProvider, cwd: string) => { trusted(event); return service.create(provider, cwd) })
  ipcMain.handle('agent:send', (event, input: AgentSendInput | AgentModelRetry) => { trusted(event); return service.send(input) })
  ipcMain.handle('agent:stopSequence', (event, sessionId: string, id: string) => { trusted(event); return service.stopSequence(sessionId,id) })
  ipcMain.handle('agent:stop', (event, sessionId: string) => { trusted(event); service.stop(sessionId) })
  ipcMain.handle('agent:approvalMode', (event, sessionId: string, mode: ApprovalMode) => {
    trusted(event)
    service.setApprovalMode(sessionId, mode)
  })
  ipcMain.handle('agent:answer', (event, sessionId: string, requestId: string, answer: AgentAnswer) => { trusted(event); service.answer(sessionId, requestId, answer) })
  return service
}
