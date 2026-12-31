import type { ApprovalMode, AgentAnswer, AgentProvider, AgentSendInput, FollowUp, AgentRetry, PastedImage } from '@core/agent'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { SetupAction } from '@core/codexSetup'
import type { Registry } from '../host'
import { referenceFiles } from './files'
import { agentDirectory, savePastedImages } from './pastedImages'
import { checkSetup } from './setup'
import { checkCodexAccount } from './codexAccount'
import { bohu } from './bohuAccount'
import type { AgentService } from './service'

export async function registerAgentIpc({ handle }: Registry, service: AgentService, { userData, currentRoot, openExternal }: {
  userData: string
  currentRoot: () => string | null
  openExternal?: (url: string) => Promise<void>
}) {
  handle('agent:referenceFiles', async (_, cwd: string) => {
    const root = currentRoot()
    if (!root || !cwd) throw new Error('工作目录无效')
    const result = await referenceFiles(root, cwd)
    if (root !== currentRoot()) throw new Error('工作目录已切换')
    return result
  })
  handle('agent:pasteImages', async (_, cwd: string, images: PastedImage[]) =>
    savePastedImages(await agentDirectory(cwd, currentRoot(), service.snapshot().sessions.map(s => s.cwd)), images))
  handle('agent:snapshot', () => service.snapshot())
  const checked = join(userData, 'codex-verified')
  service.verifiedTransport = await fs.access(checked).then(() => true, () => false)
  const probes = new Map<string, AbortController>()
  handle('agent:setup', async (caller, action: SetupAction) => {
    if (!['inspect', 'login', 'test'].includes(action)) throw Error('Invalid setup action')
    if (action === 'login' && !openExternal) throw Error('请在终端运行 codex login')
    const { id } = caller
    if (probes.has(id)) throw Error('Already checking')
    const controller = new AbortController()
    const cancel = () => controller.abort()
    probes.set(id, controller)
    caller.onClose(cancel)
    try {
      const cli = (await service.detect()).find(item => item.provider === 'codex')
      const result = await checkSetup(cli, action, url => openExternal!(url), controller.signal)
      if (result.status === 'ready') {
        service.verifiedTransport = true
        await fs.writeFile(checked, '1', { mode: 0o600 }).catch(() => {})
      }
      return result
    } finally {
      probes.delete(id)
    }
  })
  handle('agent:cancelSetup', caller => probes.get(caller.id)?.abort())
  handle('agent:detect', async (_, provider?: AgentProvider) => {
    const installations = await service.detect()
    const cli = installations.find(item => item.provider === 'codex' && item.available)
    if (provider !== 'codex' || !cli?.executable) return installations
    const signedIn = bohu.signedIn() ? await bohu.status() : undefined
    const accountLabel = signedIn?.user ? '唐伯虎账号 · ' + signedIn.user.name : await checkCodexAccount(cli.executable)
    return installations.map(item => item === cli ? { ...item, accountLabel } : item)
  })
  handle('agent:create', (_, provider: AgentProvider, cwd: string, model?: string, effort?: string) => { return service.create(provider, cwd, model, effort) })
  handle('agent:models', (_, provider: AgentProvider, refresh?: boolean) => { return service.models(provider, refresh === true) })
  handle('agent:setModel', (_, sessionId: string, model: string) => { service.setModel(sessionId, model) })
  handle('agent:rename', (_, sessionId: string, title: string) => { service.rename(sessionId, title) })
  handle('agent:setEffort', (_, sessionId: string, effort: string | null) => { service.setEffort(sessionId, effort) })
  handle('agent:send', (_, input: AgentSendInput | AgentRetry) => { return service.send(input) })
  handle('agent:followUp', (_, request: FollowUp) => { return service.followUp(request) })
  handle('agent:stopSequence', (_, sessionId: string, id: string) => { return service.stopSequence(sessionId,id) })
  handle('agent:undoProject', (_, sessionId: string, messageId: string, undo: boolean) => service.undoProject(sessionId, messageId, undo === true))
  handle('agent:compact', (_, sessionId: string) => service.compact(sessionId))
  handle('agent:context', (_, sessionId: string) => service.context(sessionId))
  handle('agent:contextLimit', (_, sessionId: string, limit: number | null) => service.setContextLimit(sessionId, limit))
  handle('agent:stop', (_, sessionId: string) => { service.stop(sessionId) })
  handle('agent:remove', (_, sessionId: string) => service.remove(sessionId))
  handle('agent:autoApprove', (_, on: boolean) => service.setAutoApprove(on))
  handle('agent:promptConfirmation', () => service.promptConfirmation())
  handle('agent:setPromptConfirmation', (_, on: boolean) => service.setPromptConfirmation(on))
  handle('agent:mediaPreferences', () => service.mediaPreferences())
  handle('agent:setMediaPreferences', (_, text: string | null) => service.setMediaPreferences(text))
  handle('agent:approvalMode', (_, sessionId: string, mode: ApprovalMode) => {
    service.setApprovalMode(sessionId, mode)
  })
  handle('agent:answer', (_, sessionId: string, requestId: string, answer: AgentAnswer) => { service.answer(sessionId, requestId, answer) })
  handle('agent:answerAsk', (_, sessionId: string, messageId: string, answers: Record<string, string[]> | null) => service.answerAsk(sessionId, messageId, answers))
}
