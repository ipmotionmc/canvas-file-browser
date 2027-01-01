import type { AgentRequest, AgentSink } from '@core/agent'
import { scopedPath } from './files'

type Params = {
  reason?: string
  command?: string
  cwd?: string
  kind?: string
  itemId?: string
  threadId?: string
  turnId?: string
  approvalId?: string
  environmentId?: string
  grantRoot?: string
  additionalPermissions?: unknown
  networkApprovalContext?: unknown
  availableDecisions?: unknown[] | null
}

interface PermissionParams { reason?: string | null; cwd?: string; permissions?: Record<string, unknown> | null }
type FileChange = { path: string; kind?: { move_path?: string | null } }
type Decision = 'accept' | 'acceptForSession' | 'cancel' | 'decline'

// Constructed for each runCodex invocation. Never reuse across prompts, retries or projects.
// In particular, a CLI-suggested prefix rule would persist beyond this run.
export class CodexApprovals {
  private readonly commands = new Set<string>()
  private readonly pending = new Map<string, Promise<Decision>>()
  private readonly files = new Map<string, string[]>()

  constructor(private root: string, private sink: Pick<AgentSink, 'request'>, private signal: AbortSignal) {}

  fileChange(id: string, changes?: FileChange[]) {
    if (!changes) this.files.delete(id)
    else this.files.set(id, [...new Set(changes.flatMap(change => change.kind?.move_path
      ? [change.path, change.kind.move_path] : [change.path]))])
  }

  /** Access beyond the project, such as a folder elsewhere or the network, for this turn. Always the user's own answer. */
  async permissions(p: PermissionParams) {
    const wanted = Object.fromEntries(Object.entries(p.permissions ?? {}).filter(([, value]) => value))
    const none = { permissions: {}, scope: 'turn' as const }
    if (this.signal.aborted || !Object.keys(wanted).length) return none
    const answer = await this.sink.request({ kind: 'approval', title: 'Codex 请求额外权限',
      detail: [p.reason, p.cwd, JSON.stringify(wanted, null, 2)].filter(Boolean).join('\n') })
    return answer.approved && !this.signal.aborted ? { ...none, permissions: wanted } : none
  }

  async decide(type: 'command' | 'files', p: Params): Promise<Decision> {
    const allowed = (choice: string) => p.availableDecisions == null ||
      (Array.isArray(p.availableDecisions) && p.availableDecisions.includes(choice))
    const decline = allowed('decline') ? 'decline' : 'cancel'
    if (this.signal.aborted || !allowed('accept')) return decline

    const command = type === 'command'
    const files = command ? [] : this.files.get(p.itemId ?? '') ?? []
    const eligible = !p.grantRoot && !p.additionalPermissions && !p.networkApprovalContext &&
      !p.approvalId && (p.environmentId == null || p.environmentId === 'local')
    let key: string | undefined
    if (eligible && command && (p.kind == null || p.kind === 'command') && p.command?.trim() &&
        p.cwd) {
      key = JSON.stringify([p.threadId, p.turnId, p.environmentId, p.cwd, p.command, p.reason])
    }
    const localFiles = eligible && !command &&
      files.length > 0 && files.length <= 100 &&
      (await Promise.all(files.map(path => typeof path === 'string' && !!path && scopedPath(this.root, path)))).every(Boolean)
    const rememberFiles = localFiles && allowed('acceptForSession')
    const request: Omit<AgentRequest, 'id'> = {
      kind: 'approval',
      title: command ? 'Codex 请求执行操作' : 'Codex 请求修改文件',
      detail: [p.reason, p.command, p.cwd, ...files, p.grantRoot,
        p.networkApprovalContext && JSON.stringify(p.networkApprovalContext),
        p.additionalPermissions && JSON.stringify(p.additionalPermissions)].filter(Boolean).join('\n') || '请确认本次操作。',
      ...(localFiles && { autoEligible: true }),
      ...(rememberFiles && { turnApproval: type }),
      ...(decline === 'cancel' && { cancelOnDeny: true }),
    }
    const ask = async (): Promise<Decision> => {
      if (key && p.cwd && await scopedPath(this.root, p.cwd)) {
        request.autoEligible = true
        request.turnApproval = 'command'
        if (this.commands.has(key) && !this.signal.aborted) return 'accept'
      }
      if (this.signal.aborted) return decline
      const answer = await this.sink.request(request)
      if (!answer.approved || this.signal.aborted) return decline
      if (!answer.allowForTurn) return 'accept'
      if (rememberFiles) return 'acceptForSession'
      if (!key || !request.autoEligible) return decline
      this.commands.add(key)
      return 'accept'
    }
    if (!key) return ask()

    // Parallel duplicates wait for the first choice. A single-use answer is never shared.
    while (this.pending.has(key)) {
      const previous = await this.pending.get(key)
      if (previous !== 'accept') return decline
    }
    if (this.signal.aborted) return decline
    const result = ask()
    this.pending.set(key, result)
    try { return await result } finally { this.pending.delete(key) }
  }
}
