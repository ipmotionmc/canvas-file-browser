import type { LayoutSnapshot, LayoutWrite, LayoutSaveResult } from '@core/directoryLayout'
import type { Entry, Resolved, Completion, MoveResult, DirectoryChange, FileClipboardState, PasteResult, ImageWrite, SaveImagesResult } from '@core/types'
import type { NewFileKind } from '@core/fileTemplates'
import type { FileTaskProgress } from '@core/fileTask'
import type { ApprovalMode, AgentAnswer, AgentEvent, AgentInstallation, AgentModel, AgentProvider, AgentSendInput, FollowUp, AgentRetry, AgentSession, AgentSnapshot } from '@core/agent'
import type { CsvAttachment, CsvSchema, CsvSchemaResult, CsvSnapshot } from '@core/csvTable'

import type {Seed,SeedHistory} from '@core/seed'
import type { UpdateAction, UpdateState } from '@core/updates'

/** Electron IPC or the local server's HTTP and event stream. */
export interface Transport {
  invoke(channel: string, ...args: unknown[]): Promise<any>
  send(channel: string, ...args: unknown[]): void
  on(channel: string, listener: (event: unknown, ...args: any[]) => void): void
  removeListener(channel: string, listener: (event: unknown, ...args: any[]) => void): void
}
/** electron: the client's window. browser: the browser edition on this computer. phone: a phone the client let in. */
/** The system's three buttons lie over the top row of the page. */
export interface WindowFrame {
  /** Shown on another system than Windows, for working on it. The page draws the buttons itself. */
  pretend: boolean
  symbols(color: string): void
  press(button: 'minimize' | 'maximize' | 'close'): void
}
export interface HostInfo { frame?: WindowFrame; platform: string; shell: 'electron' | 'browser' | 'phone'; assets: string; filePath?: (file: File) => string }

export function createDesktopApi(ipc: Transport, { platform, frame, shell, assets, filePath }: HostInfo) {
  return {
  updates: {
    mounted: () => ipc.send('updates:mounted'),
    action: (action?: UpdateAction): Promise<UpdateState> => ipc.invoke('updates:action', action),
    listen: (fn: (state: UpdateState) => void) => {
      const handle = (_: unknown, state: UpdateState) => fn(state)
      ipc.on('updates:change', handle)
      return () => { ipc.removeListener('updates:change', handle) }
    },
    /** The app menu found an update and asks the window to show it with its notes. */
    onShow: (fn: (state: UpdateState) => void) => {
      const handle = (_: unknown, state: UpdateState) => fn(state)
      ipc.on('updates:show', handle)
      return () => { ipc.removeListener('updates:show', handle) }
    },
  },
  /** What happened on this computer, kept here until the person packs and sends it. Client window only. */
  logs: {
    slow: (report: import('@core/diagnostics').SlowReport): Promise<void> => ipc.invoke('logs:slow', report),
    state: (): Promise<import('@core/diagnostics').LogState> => ipc.invoke('logs:state'),
    open: (): Promise<string> => ipc.invoke('logs:open'),
    /** Packs everything into one file in the downloads folder and returns its name. */
    export: (words: string): Promise<string> => ipc.invoke('logs:export', words),
  },
  /** How the client is used, in numbers only. Client window only. */
  usageReports: {
    state: (): Promise<import('@core/usageReports').UsageReportsState> => ipc.invoke('usage-reports:state'),
    /** The person has seen what is counted. */
    told: (): Promise<void> => ipc.invoke('usage-reports:told'),
    turn: (on: boolean): Promise<import('@core/usageReports').UsageReportsState> => ipc.invoke('usage-reports:turn', on),
  },
  mediaSettings: {
    read: (): Promise<import('@core/mediaSettings').MediaSettings> => ipc.invoke('media:settings'),
    save: (patch: import('@core/mediaSettings').MediaKeyPatch | null): Promise<import('@core/mediaSettings').MediaSettings> =>
      ipc.invoke('media:settings', patch),
    listen: (fn: () => void) => {
      const handle = () => fn()
      ipc.on('media:configured', handle)
      return () => { ipc.removeListener('media:configured', handle) }
    },
  },
  seeds:{
    jobs:(_root:string):Promise<import('@core/media').ProjectJob[]>=>ipc.invoke('seeds:jobs'),
    save:(dir:string,seed:Seed):Promise<string>=>ipc.invoke('seeds:save',dir,seed),
    update:(path:string,expected:Seed,next:Seed):Promise<string>=>ipc.invoke('seeds:update',path,expected,next),
    renew:(path:string,expected:Seed,next:Seed):Promise<string>=>ipc.invoke('seeds:renew',path,expected,next),
    history:(path:string):Promise<SeedHistory>=>ipc.invoke('seeds:history',path),
    attach:(path:string,seed:Seed):Promise<void>=>ipc.invoke('seeds:attach',path,seed),
    snapshot:(id:string,index:number):Promise<Uint8Array>=>ipc.invoke('seeds:snapshot',id,index),
    capabilities:():Promise<import('@core/referenceVideo').MediaCapabilities>=>ipc.invoke('seeds:capabilities'),
    submit:(path:string,seed:Seed,sessionId?:string|null):Promise<boolean>=>ipc.invoke('seeds:submit',path,seed,sessionId),
    resume:(id:string):Promise<void>=>ipc.invoke('seeds:resume',id),
    /** Saves a manuscript and subtitles beside a recording or a video, and answers with their paths once they are there. */
    transcribe:(path:string,speakers:boolean):Promise<import('@core/transcript').TranscriptFiles>=>ipc.invoke('seeds:transcribe',path,speakers)
  },
  browser: {
    exportIpvise: (project: string, scope: import('@core/ipviseRoute').IpScope, originals: boolean): Promise<import('@core/ipviseRoute').IpExport | null> =>
      ipc.invoke('ipvise:export', project, scope, originals),
    finishIpvise: () => ipc.send('ipvise:finish'),
    onIpviseProgress: (listener: (v: import('@core/ipviseRoute').IpProgress) => void) => {
      const update = (_event: unknown, value: import('@core/ipviseRoute').IpProgress) => listener(value)
      ipc.on('ipvise:progress', update)
      return () => { ipc.removeListener('ipvise:progress', update) }
    },
    run: (request: import('@core/douyin').CaptureRequest | {kind:'open';url:string}):Promise<import('@core/douyin').CaptureResult|{opened:string}> => ipc.invoke('browser:run',request),
    onFocus: (listener:()=>void)=>{
      const update=()=>listener()
      ipc.on('browser:focus',update)
      return ()=>{ipc.removeListener('browser:focus',update)}
    },
    onProgress: (listener:(value:import('@core/douyin').CaptureProgress)=>void)=>{
      const update=(_event:unknown,value:import('@core/douyin').CaptureProgress)=>listener(value)
      ipc.on('browser:progress',update)
      return ()=>{ipc.removeListener('browser:progress',update)}
    },
    action: (action: import('@core/browser').BrowserAction) => ipc.send('browser:action', action),
    picture: (): Promise<string | null> => ipc.invoke('browser:picture'),
    onState: (listener: (state: import('@core/browser').BrowserState) => void) => {
      const update = (_event: unknown, state: import('@core/browser').BrowserState) => listener(state)
      ipc.on('browser:state', update)
      return () => { ipc.removeListener('browser:state', update) }
    }
  },
  history: {
    open: ():Promise<void>=>ipc.invoke('history:open'),
    active: ():Promise<boolean>=>ipc.invoke('history:active'),
    scene: (scene:import('@core/canvasScene').CanvasScene,viewer?:string|null):Promise<void>=>ipc.invoke('history:scene',scene,viewer),
    subscribe:(listener:(on:boolean)=>void)=>{
      const receive=(_event:unknown,on:boolean)=>listener(on)
      ipc.on('history:active',receive)
      return ()=>ipc.removeListener('history:active',receive)
    }
  },
  recording: {
    status: (): Promise<import('@core/canvasScene').RecordingStatus> => ipc.invoke('recording:status'),
    start: (path: string, sessionId?: string): Promise<import('@core/canvasScene').RecordingStatus> => ipc.invoke('recording:start', path, sessionId),
    resume: (path: string, sessionId?: string): Promise<import('@core/canvasScene').RecordingStatus|null> => ipc.invoke('recording:resume', path, sessionId),
    scene: (scene: import('@core/canvasScene').CanvasScene, viewer?: string | null): Promise<void> => ipc.invoke('recording:scene', scene, viewer),
    stop: (): Promise<{ path: string; status: import('@core/canvasScene').RecordingStatus }> => ipc.invoke('recording:stop'),
    export: (): Promise<string | null> => ipc.invoke('recording:export'),
  } satisfies import('@core/canvasScene').RecordingHost,
  csv: {
    read: (path: string): Promise<CsvSnapshot> => ipc.invoke('csv:read', path),
    edit: (path: string, edit: import('@core/csvEdit').CsvEdit, revision: string): Promise<string> => ipc.invoke('csv:edit', path, edit, revision),
    saveSchema: (path: string, schema: CsvSchema, revision: string | null): Promise<CsvSchemaResult> => ipc.invoke('csv:schema', path, schema, revision),
    attachments: (path: string, references: string[]): Promise<CsvAttachment[]> => ipc.invoke('csv:attachments', path, references),
  },
  agent: {
    setup: (action: import('@core/codexSetup').SetupAction): Promise<import('@core/codexSetup').CodexSetup> =>
      ipc.invoke('agent:setup', action),
    cancelSetup: (): Promise<void> => ipc.invoke('agent:cancelSetup'),
    installGuide: (): Promise<void> => ipc.invoke('agent:installGuide'),
    openDirectory: (target: { project: string } | { sessionId: string }): Promise<void> => ipc.invoke('agent:openDirectory', target),
    revealSession: (id: string): Promise<void> => ipc.invoke('agent:revealSession', id),
    referenceFiles: (cwd: string): Promise<{ files: import('@core/agent').AgentReference[]; partial: boolean }> =>
      ipc.invoke('agent:referenceFiles', cwd),
    pickImages: (cwd: string): Promise<import('@core/agent').AgentReference[]> => ipc.invoke('agent:pickImages',cwd),
    pasteImages: (cwd: string, images: import('@core/agent').PastedImage[]): Promise<import('@core/agent').AgentReference[]> =>
      ipc.invoke('agent:pasteImages', cwd, images),
    snapshot: (): Promise<AgentSnapshot> => ipc.invoke('agent:snapshot'),
    detect: (provider?: AgentProvider): Promise<AgentInstallation[]> => ipc.invoke('agent:detect', provider),
    create: (provider: AgentProvider, cwd: string, model?: string, effort?: string): Promise<AgentSession> => ipc.invoke('agent:create', provider, cwd, model, effort),
    models: (provider: AgentProvider, refresh?: boolean): Promise<AgentModel[]> => ipc.invoke('agent:models', provider, refresh),
    setModel: (sessionId: string, model: string): Promise<void> => ipc.invoke('agent:setModel', sessionId, model),
    setEffort: (sessionId: string, effort: string | null): Promise<void> => ipc.invoke('agent:setEffort', sessionId, effort),
    rename: (sessionId: string, title: string): Promise<void> => ipc.invoke('agent:rename', sessionId, title),
    send: (input: AgentSendInput | AgentRetry): Promise<AgentSession> => ipc.invoke('agent:send', input),
    followUp: (request: FollowUp): Promise<void> => ipc.invoke('agent:followUp', request),
    stopSequence: (sessionId: string, id: string): Promise<void> => ipc.invoke('agent:stopSequence', sessionId, id),
    stop: (sessionId: string): Promise<void> => ipc.invoke('agent:stop', sessionId),
    /** Takes back what a turn changed in the project of a plugin, or brings it back. */
    undoProject: (sessionId: string, messageId: string, undo: boolean): Promise<void> => ipc.invoke('agent:undoProject', sessionId, messageId, undo),
    /** Resolves when the conversation is summarized. */
    compact: (sessionId: string): Promise<void> => ipc.invoke('agent:compact', sessionId),
    /** The names behind what fills the context, looked up when that is not known yet. The numbers come with the usage. */
    context: (sessionId: string): Promise<import('@core/usage').ContextAnswer> => ipc.invoke('agent:context', sessionId),
    /** Where this conversation's CLI compacts by itself, in every conversation with it. Null leaves it to the CLI. */
    setContextLimit: (sessionId: string, limit: number | null): Promise<void> => ipc.invoke('agent:contextLimit', sessionId, limit),
    setApprovalMode: (sessionId: string, mode: ApprovalMode): Promise<void> => ipc.invoke('agent:approvalMode', sessionId, mode),
    setAutoApprove: (on: boolean): Promise<void> => ipc.invoke('agent:autoApprove', on),
    /** What the user wrote about generating; null while it is the default. */
    mediaPreferences: (): Promise<string | null> => ipc.invoke('agent:mediaPreferences'),
    setMediaPreferences: (text: string | null): Promise<void> => ipc.invoke('agent:setMediaPreferences', text),
    answer: (sessionId: string, requestId: string, answer: AgentAnswer): Promise<void> => ipc.invoke('agent:answer', sessionId, requestId, answer),
    remove: (sessionId: string): Promise<{ cli?: string }> => ipc.invoke('agent:remove', sessionId),
    answerAsk: (sessionId: string, messageId: string, answers: Record<string, string[]> | null): Promise<void> => ipc.invoke('agent:answerAsk', sessionId, messageId, answers),
    onEvent: (listener: (event: AgentEvent) => void) => {
      const handler = (_event: unknown, event: AgentEvent) => listener(event)
      ipc.on('agent:event', handler)
      return () => { ipc.removeListener('agent:event', handler) }
    },
  },
  runtime: {
    status: (tool: import('@core/runtime').RuntimeTool): Promise<import('@core/runtime').RuntimeStatus> => ipc.invoke('runtime:status', tool),
    install: (tool: import('@core/runtime').RuntimeTool): Promise<import('@core/runtime').RuntimeStatus> => ipc.invoke('runtime:install', tool),
    cancel: (tool: import('@core/runtime').RuntimeTool): Promise<void> => ipc.invoke('runtime:cancel', tool),
    remove: (tool: import('@core/runtime').RuntimeTool): Promise<import('@core/runtime').RuntimeStatus> => ipc.invoke('runtime:remove', tool),
    use: (tool: import('@core/runtime').RuntimeTool, value: boolean): Promise<import('@core/runtime').RuntimeStatus> => ipc.invoke('runtime:use', tool, value),
    check: (): Promise<import('@core/runtime').RuntimeStatus[]> => ipc.invoke('runtime:check'),
    listen: (fn: (status: import('@core/runtime').RuntimeStatus) => void) => {
      const handle = (_: unknown, status: import('@core/runtime').RuntimeStatus) => fn(status)
      ipc.on('runtime:change', handle)
      return () => { ipc.removeListener('runtime:change', handle) }
    },
  },
  account: {
    status: (fresh?: boolean): Promise<import('@core/bohuAccount').BohuStatus> => ipc.invoke('account:status', fresh),
    login: (email: string, password: string): Promise<import('@core/bohuAccount').BohuStatus> => ipc.invoke('account:login', email, password),
    logout: (): Promise<import('@core/bohuAccount').BohuStatus> => ipc.invoke('account:logout'),
    /** Opens the website; resolves once the user approved there and the browser came back. */
    browserLogin: (): Promise<import('@core/bohuAccount').BohuStatus> => ipc.invoke('account:browserLogin'),
    cancelLogin: (): Promise<void> => ipc.invoke('account:cancelLogin'),
    /** Opens the address of the sign-in that is waiting once more. */
    reopenLogin: (): Promise<void> => ipc.invoke('account:reopenLogin'),
    openCenter: (): Promise<void> => ipc.invoke('account:openCenter'),
    /** The address to open, while a sign-in waits for the browser. */
    onBrowser: (listener: (login: import('@core/bohuAccount').BohuLogin) => void) => {
      const handler = (_event: unknown, login: import('@core/bohuAccount').BohuLogin) => listener(login)
      ipc.on('account:browser', handler)
      return () => { ipc.removeListener('account:browser', handler) }
    },
    onChanged: (listener: (status: import('@core/bohuAccount').BohuStatus) => void) => {
      const handler = (_event: unknown, status: import('@core/bohuAccount').BohuStatus) => listener(status)
      ipc.on('account:changed', handler)
      return () => { ipc.removeListener('account:changed', handler) }
    },
  },
  works: {
    list: (): Promise<import('@core/works').WorkList> => ipc.invoke('works:list'),
    /** Publishes a file or a folder of the open project. Published before, its link shows the new version. */
    publish: (path: string): Promise<import('@core/works').Published> => ipc.invoke('works:publish', path),
    /** Publishes a work again from where it lies on this computer. */
    update: (id: string): Promise<import('@core/works').Published> => ipc.invoke('works:update', id),
    /** In the system's browser. Links of ours only. */
    open: (url: string): Promise<void> => ipc.invoke('works:open', url),
    remove: (id: string): Promise<import('@core/works').WorkUsage> => ipc.invoke('works:delete', id),
    onProgress: (listener: (progress: import('@core/works').WorkProgress) => void) => {
      const handler = (_event: unknown, progress: import('@core/works').WorkProgress) => listener(progress)
      ipc.on('works:progress', handler)
      return () => { ipc.removeListener('works:progress', handler) }
    },
    onChange: (listener: () => void) => {
      const handler = () => listener()
      ipc.on('works:changed', handler)
      return () => { ipc.removeListener('works:changed', handler) }
    },
  },
  usage: {
    read: (): Promise<import('@core/usage').UsageReport> => ipc.invoke('usage:read'),
    /** Asks the signed-in CLIs, at most once a minute unless fresh. */
    accounts: (fresh?: boolean): Promise<import('@core/usage').AccountUsage[]> => ipc.invoke('usage:accounts', fresh),
    onChange: (listener: () => void) => {
      const handler = () => listener()
      ipc.on('usage:changed', handler)
      return () => { ipc.removeListener('usage:changed', handler) }
    },
    onAccounts: (listener: (all: import('@core/usage').AccountUsage[]) => void) => {
      const handler = (_event: unknown, all: import('@core/usage').AccountUsage[]) => listener(all)
      ipc.on('usage:accounts', handler)
      return () => { ipc.removeListener('usage:accounts', handler) }
    },
  },
  skills: {
    list: (): Promise<import('@core/skills').SkillInfo[]> => ipc.invoke('skills:list'),
    /** digest: what the user was shown. */
    allow: (id: string, digest: string): Promise<import('@core/skills').SkillInfo[]> => ipc.invoke('skills:allow', id, digest),
    /** Returns the skill's id. */
    save: (skill: import('@core/skills').SkillDraft): Promise<string> => ipc.invoke('skills:save', skill),
    remove: (id: string): Promise<void> => ipc.invoke('skills:remove', id),
    /** Installs one of the library, or its present version over an installed one. Returns the installed skill's id. */
    install: (id: string): Promise<string> => ipc.invoke('skills:install', id),
    /** Keeps a project's skill for all projects. */
    copy: (id: string): Promise<string> => ipc.invoke('skills:copy', id),
    /** Takes in what earlier versions kept in the interface. Returns the titles it could not take. */
    adopt: (list: unknown[]): Promise<string[]> => ipc.invoke('skills:adopt', list),
    /** The client window only: asks for a folder with one or several skills. Null when nothing was chosen. */
    pick: (): Promise<{ made: string[]; failed: string[] } | null> => ipc.invoke('skills:pick'),
    reveal: (id: string): Promise<void> => ipc.invoke('skills:reveal', id),
    onChange: (listener: () => void) => {
      const handler = () => listener()
      ipc.on('skills:changed', handler)
      return () => { ipc.removeListener('skills:changed', handler) }
    },
  },
  plugins: {
    list: (): Promise<import('@core/plugins').PluginInfo[]> => ipc.invoke('plugins:list'),
    /** What it tells the agents of its projects. */
    guides: (key: string): Promise<{ title: string; text: string }[]> => ipc.invoke('plugins:guides', key),
    look: (key: string, kind: import('@core/plugins').LookKind): Promise<Uint8Array | null> => ipc.invoke('plugins:look', key, kind),
    /** seen: the permissions the user was shown. */
    /** opens: the files it opens, as shown. auto: while it is written, changed code runs at once. */
    enable: (key: string, on: boolean, seen?: string[], more?: { opens?: string[]; auto?: boolean }): Promise<import('@core/plugins').PluginInfo[]> => ipc.invoke('plugins:enable', key, on, seen, more),
    /** Switches one permission off or on again. Pages of the plugin are closed when they lose something. */
    permit: (key: string, point: import('@core/plugins').PluginPoint, on: boolean): Promise<import('@core/plugins').PluginInfo[]> => ipc.invoke('plugins:permit', key, point, on),
    /** Takes a newer version that asks for more. seen: the additional permissions the user was shown. */
    update: (key: string, seen: string[]): Promise<import('@core/plugins').PluginInfo[]> => ipc.invoke('plugins:update', key, seen),
    open: (key: string, view: string, path: string): Promise<import('@core/plugins').PluginPage> => ipc.invoke('plugins:open', key, view, path),
    /** A page of its own, which belongs to no project. */
    /** Another plugin for an opened page. project: what the user chose for it, '' to ask again. */
    use: (token: string, id: string, project?: string): Promise<import('@core/plugins').PluginLoan> => ipc.invoke('plugins:use', token, id, project),
    /** A page inside an opened one asked to be connected. The secret says which it is. */
    inside: (token: string, secret: string): Promise<import('@core/plugins').PluginPage> => ipc.invoke('plugins:inside', token, secret),
    /** A page of an extension over the window, for an opened page with the point it belongs to. */
    dialog: (token: string, key: string, name: string): Promise<import('@core/plugins').PluginPage> => ipc.invoke('plugins:dialog', token, key, name),
    /** What a plugin adds to others, and others to it. */
    extensions: (key: string): Promise<import('@core/plugins').ExtensionState[]> => ipc.invoke('plugins:extensions', key),
    /** For a colleague: the plugins they were let in to. */
    shared: (): Promise<import('@core/phone').SharedPlugin[]> => ipc.invoke('plugins:shared'),
    openApp: (key: string, phone: boolean): Promise<import('@core/plugins').PluginPage> => ipc.invoke('plugins:openApp', key, phone),
    /** The page in which the user chooses what a new project is about. */
    openPick: (key: string, kind: string): Promise<import('@core/plugins').PluginPage> => ipc.invoke('plugins:openPick', key, kind),
    /** For a page that signs in to a website of its plugin. It is over once the browser comes back, or the user gave up. */
    signIn: (token: string, request: { url: string; state: string }): Promise<import('@core/plugins').PluginSignIn> => ipc.invoke('plugins:signIn', token, request),
    signInAgain: (token: string): Promise<void> => ipc.invoke('plugins:signInAgain', token),
    cancelSignIn: (token: string): Promise<void> => ipc.invoke('plugins:cancelSignIn', token),
    /** Where the browser was sent, and whether that failed. */
    onBrowser: (listener: (token: string, link: { url: string; failed: boolean }) => void) => {
      const handler = (_event: unknown, token: string, link: { url: string; failed: boolean }) => listener(token, link)
      ipc.on('plugins:browser', handler)
      return () => { ipc.removeListener('plugins:browser', handler) }
    },
    /** Plugins that can be installed from their makers' lists. */
    offers: (): Promise<import('@core/plugins').PluginOffer[]> => ipc.invoke('plugins:offers'),
    /** seen: what the user was shown and agreed to. */
    installOffer: (id: string, seen: { version: string; permissions: string[]; opens: string[]; extends?: string[] }): Promise<void> => ipc.invoke('plugins:installOffer', id, seen),
    /** Looks for newer versions now. */
    checkOffers: (): Promise<void> => ipc.invoke('plugins:checkOffers'),
    onOffers: (listener: () => void) => {
      const handler = () => listener()
      ipc.on('plugins:offersChanged', handler)
      return () => { ipc.removeListener('plugins:offersChanged', handler) }
    },
    /** What enabled plugins can open as projects of their own. */
    projectKinds: (): Promise<import('@core/plugins').ProjectKind[]> => ipc.invoke('plugins:projectKinds'),
    /** The page for the project that is open. It ends with the project. */
    openProject: (phone: boolean): Promise<import('@core/plugins').PluginPage> => ipc.invoke('plugins:openProject', phone),
    status: (): Promise<Record<string, import('@core/plugins').PluginStatus>> => ipc.invoke('plugins:status'),
    activity: (key: string): Promise<import('@core/plugins').PluginActivity[]> => ipc.invoke('plugins:activity', key),
    clearActivity: (key: string): Promise<void> => ipc.invoke('plugins:clearActivity', key),
    /** An error on a page, for its activity. */
    report: (token: string, text: string): Promise<void> => ipc.invoke('plugins:report', token, text),
    /** Starts the process again, or ends it. */
    backend: (key: string, on: boolean): Promise<void> => ipc.invoke('plugins:backend', key, on),
    remove: (key: string): Promise<import('@core/plugins').PluginInfo[]> => ipc.invoke('plugins:remove', key),
    close: (token: string): Promise<void> => ipc.invoke('plugins:close', token),
    call: (token: string, method: string, args: unknown[]): Promise<unknown> => ipc.invoke('plugins:call', token, method, args),
    resolve: (token: string, path: string): Promise<Entry | null> => ipc.invoke('plugins:resolve', token, path),
    log: (token: string): Promise<string[]> => ipc.invoke('plugins:log', token),
    picture: (entry: Entry): Promise<Uint8Array | import('@core/plugins').PluginPage | null> => ipc.invoke('plugins:picture', entry),
    keepPicture: (token: string, entry: Entry, base64: string): Promise<void> => ipc.invoke('plugins:keepPicture', token, entry, base64),
    checked: (id: string, result: { errors: string[]; text: string; ready: boolean; over?: number }): Promise<void> => ipc.invoke('plugins:checked', id, result),
    plain: (path: string, plain: boolean): Promise<void> => ipc.invoke('plugins:plain', path, plain),
    create: (dir: string, key: string, view: string): Promise<string> => ipc.invoke('plugins:create', dir, key, view),
    /** place: where to make the source folder of a page of its own. Without it the plugin opens files of this project. */
    develop: (name: string, id: string, place?: string, point?: string): Promise<{ key: string; dir: string }> => ipc.invoke('plugins:develop', name, id, ...(place ? [place, ...(point ? [point] : [])] : [])),
    /** Where something can be written for an installed plugin. */
    writable: (): Promise<import('@core/plugins').WritablePoint[]> => ipc.invoke('plugins:writable'),
    /** Copies what runs from a source folder to the installed plugins. Returns the key it has there. */
    install: (key: string): Promise<string> => ipc.invoke('plugins:install', key),
    /** Where source folders go unless the user chooses another place. */
    home: (): Promise<string> => ipc.invoke('plugins:home'),
    /** Lists a source folder that is already there. */
    link: (source: string): Promise<string> => ipc.invoke('plugins:link', source),
    /** How pages look now, and would in the other theme. */
    looks: (looks: Record<'now' | 'light' | 'dark', import('@core/pluginLook').HostLook>): Promise<void> => ipc.invoke('plugins:looks', looks),
    /** Where any browser on this computer can open one that is being written. */
    devUrl: (key: string): Promise<string | null> => ipc.invoke('plugins:devUrl', key),
    pickPlace: (): Promise<string | null> => ipc.invoke('plugins:pickPlace'),
    onStatus: (listener: (status: Record<string, import('@core/plugins').PluginStatus>) => void) => {
      const handler = (_event: unknown, status: Record<string, import('@core/plugins').PluginStatus>) => listener(status)
      ipc.on('plugins:status', handler)
      return () => { ipc.removeListener('plugins:status', handler) }
    },
    onActivity: (listener: (key: string) => void) => {
      const handler = (_event: unknown, key: string) => listener(key)
      ipc.on('plugins:activity', handler)
      return () => { ipc.removeListener('plugins:activity', handler) }
    },
    /** Somebody clicked a notification of a plugin. */
    onReveal: (listener: (key: string) => void) => {
      const handler = (_event: unknown, key: string) => listener(key)
      ipc.on('plugins:reveal', handler)
      return () => { ipc.removeListener('plugins:reveal', handler) }
    },
    /** A conversation prepared a new plugin for the user to confirm. */
    onOffer: (listener: (offer: { name: string; wish: string; folder?: string; extends?: string }) => void) => {
      const handler = (_event: unknown, offer: { name: string; wish: string; folder?: string; extends?: string }) => listener(offer)
      ipc.on('plugins:offer', handler)
      return () => { ipc.removeListener('plugins:offer', handler) }
    },
    onChange: (listener: (keys: string[]) => void) => {
      const handler = (_event: unknown, keys: string[]) => listener(keys)
      ipc.on('plugins:changed', handler)
      return () => { ipc.removeListener('plugins:changed', handler) }
    },
    onEvent: (listener: (token: string, name: string, value: unknown) => void) => {
      const handler = (_event: unknown, token: string, name: string, value: unknown) => listener(token, name, value)
      ipc.on('plugins:event', handler)
      return () => { ipc.removeListener('plugins:event', handler) }
    },
    onShow: (listener: (entry: Entry) => void) => {
      const handler = (_event: unknown, entry: Entry) => listener(entry)
      ipc.on('plugins:show', handler)
      return () => { ipc.removeListener('plugins:show', handler) }
    },
    onCheck: (listener: (id: string, page: import('@core/plugins').PluginPage) => void) => {
      const handler = (_event: unknown, id: string, page: import('@core/plugins').PluginPage) => listener(id, page)
      ipc.on('plugins:check', handler)
      return () => { ipc.removeListener('plugins:check', handler) }
    },
  },
  /** The canvas is drawn here, so this window answers what agents ask about it and shows what they do. */
  canvas: {
    onRequest: (listener: (id: string, request: import('@core/canvasOps').CanvasRequest) => void) => {
      const handler = (_event: unknown, id: string, request: import('@core/canvasOps').CanvasRequest) => listener(id, request)
      ipc.on('canvas:request', handler)
      return () => { ipc.removeListener('canvas:request', handler) }
    },
    /** taken: resolves to false when another window is already on it. */
    answer: (id: string, state: 'taken' | 'done' | 'failed', value?: unknown): Promise<boolean> => ipc.invoke('canvas:answer', id, state, value),
    onActivity: (listener: (activity: import('@core/canvasOps').CanvasActivity) => void) => {
      const handler = (_event: unknown, activity: import('@core/canvasOps').CanvasActivity) => listener(activity)
      ipc.on('canvas:activity', handler)
      return () => { ipc.removeListener('canvas:activity', handler) }
    },
    undo: (batch: string): Promise<{ text: string; skipped: number; paths: string[] }> => ipc.invoke('canvas:undo', batch),
  },
  readLayout: (path: string): Promise<LayoutSnapshot> => ipc.invoke('layout:read', path),
  saveLayouts: (writes: LayoutWrite[]): Promise<LayoutSaveResult> => ipc.invoke('layout:save', writes),
  /** Letting phones on the same network use the open project. Only the client's window has these. */
  phone: {
    status: (): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:status'),
    enable: (on: boolean): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:enable', on),
    renew: (): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:renew'),
    choose: (address: string): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:choose', address),
    answer: (id: string, allow: boolean): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:answer', id, allow),
    remove: (id: string): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:remove', id),
    /** Lets colleagues ask for this one plugin, or ends it for all of them. */
    share: (plugin: string, on: boolean): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:share', plugin, on),
    /** The name of the user, as colleagues see it. */
    call: (name: string): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:call', name),
    admit: (id: string, allow: boolean): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:admit', id, allow),
    dismiss: (id: string, plugin?: string): Promise<import('@core/phone').PhoneStatus> => ipc.invoke('phone:dismiss', id, plugin),
    listen: (fn: (status: import('@core/phone').PhoneStatus) => void) => {
      const handle = (_: unknown, status: import('@core/phone').PhoneStatus) => fn(status)
      ipc.on('phone:changed', handle)
      return () => { ipc.removeListener('phone:changed', handle) }
    },
  },
  projects: {
    /** more: projects known from their conversations. earlier: what the window remembered before the list was kept here. */
    list: (more: string[], earlier: string[]): Promise<import('@core/projects').ProjectItem[]> => ipc.invoke('projects:list', more, earlier),
    /** Asks where, makes the folder and returns it. kind: plugin/kind, or empty for an ordinary folder. chosen: what was picked for it, with the content of its file. Null when the user thought better of it. */
    create: (kind: string, chosen?: { name: string; content: string }): Promise<string | null> => ipc.invoke('projects:create', kind, chosen),
    /** Asks for a file that is there already. The folder it lies in becomes the project. */
    adopt: (kind: string): Promise<string | null> => ipc.invoke('projects:adopt', kind),
    /** From the list only. */
    remove: (path: string): Promise<void> => ipc.invoke('projects:remove', path),
    onChange: (listener: () => void) => {
      const handler = () => listener()
      ipc.on('projects:changed', handler)
      return () => { ipc.removeListener('projects:changed', handler) }
    },
  },
  /** Another device opened a project, so this one follows. */
  onProject: (listener: (entry: Entry) => void) => {
    const handler = (_event: unknown, entry: Entry) => listener(entry)
    ipc.on('project:changed', handler)
    return () => { ipc.removeListener('project:changed', handler) }
  },
  /** Another device is about to open a project. Answers once nothing written here would be lost, or with the reason why not. */
  onProjectSettle: (ready: () => Promise<string | undefined>) => {
    const handler = (_event: unknown, id: number) => {
      void ready().catch(String).then(reason => ipc.invoke('project:settled', id, reason)).catch(() => {})
    }
    ipc.on('project:settle', handler)
    return () => { ipc.removeListener('project:settle', handler) }
  },
  root: (): Promise<Entry | null> => ipc.invoke('fs:root'),
  /** Makes the sample project unless it is there, and returns its folder. Client window only. */
  sample: (locale: string): Promise<string> => ipc.invoke('sample:open', locale),
  pickRoot: (): Promise<Entry | null> => ipc.invoke('fs:pickRoot'),
  resolve: (input: string): Promise<Resolved> => ipc.invoke('fs:resolve', input),
  complete: (input: string): Promise<Completion> => ipc.invoke('fs:complete', input),
  setRoot: (path: string): Promise<Entry | null> => ipc.invoke('fs:setRoot', path),
  move: (src: string, destDir: string, exactName?: string): Promise<MoveResult> => ipc.invoke('fs:move', src, destDir, exactName),
  mkdir: (dir: string, name?: string): Promise<MoveResult> => ipc.invoke('fs:mkdir', dir, name),
  rename: (src: string, name: string): Promise<MoveResult> => ipc.invoke('fs:rename', src, name),
  rmdirEmpty: (path: string): Promise<MoveResult> => ipc.invoke('fs:rmdirEmpty', path),
  createFile: (dir: string, kind: NewFileKind): Promise<MoveResult> => ipc.invoke('fs:createFile', dir, kind),
  saveImages: (dir: string, folder: string, images: ImageWrite[]): Promise<SaveImagesResult> => ipc.invoke('fs:saveImages', dir, folder, images),
  trash: (path: string, expectedRevision?: string): Promise<MoveResult> => ipc.invoke('fs:trash', path, expectedRevision),
  copyFiles: (path: string, mode: 'copy' | 'cut'): Promise<MoveResult> => ipc.invoke('clip:files', path, mode),
  fileClipboardState: (): Promise<FileClipboardState> => ipc.invoke('clip:state'),
  pasteFiles: (dir: string): Promise<PasteResult> => ipc.invoke('clip:paste', dir),
  currentFileTask: (): Promise<FileTaskProgress | null> => ipc.invoke('fs:currentTask'),
  onFileTask: (listener: (task: FileTaskProgress) => void) => {
    const handler = (_event: unknown, task: FileTaskProgress) => listener(task)
    ipc.on('fs:taskProgress', handler)
    return () => { ipc.removeListener('fs:taskProgress', handler) }
  },
  copyText: (text: string): Promise<void> => ipc.invoke('clip:write', text),
  searchProject: (request: import('@core/projectSearch').SearchRequest): Promise<import('@core/projectSearch').SearchPage> =>
    ipc.invoke('fs:search', request),
  list: (path: string): Promise<Entry[]> => ipc.invoke('fs:list', path),
  listUpdates: (path: string, names: string[]): Promise<import('@core/types').DirectoryUpdate | null> =>
    ipc.invoke('fs:listUpdates', path, names),
  watchDirectories: (root: string, paths: string[]): Promise<void> => ipc.invoke('fs:watch', root, paths),
  onDirectoryChange: (listener: (event: DirectoryChange) => void) => {
    const handler = (_event: unknown, change: DirectoryChange) => listener(change)
    ipc.on('fs:changed', handler)
    return () => { ipc.removeListener('fs:changed', handler) }
  },
  thumb: (path: string, mtime: number, fileSize: number, size: number, fileType: string, id?: string): Promise<Uint8Array | null> =>
    ipc.invoke('fs:thumb', path, mtime, fileSize, size, fileType, id),
  reveal: (path: string): Promise<void> => ipc.invoke('fs:reveal', path),
  open: (path: string): Promise<string> => ipc.invoke('fs:open', path),
  platform,
  /** Only on Windows. */
  frame,
  /** Actions that need a native window are hidden in the browser edition. */
  shell,
  /** Prefix for project files and saved tool pictures. */
  assets,
  /** Where a pasted or dropped file is on disk. Empty for pictures that are not files, and in the browser edition. */
  filePath: (file: File): string => { try { return filePath?.(file) ?? '' } catch { return '' } },
}
}

export type DesktopApi = ReturnType<typeof createDesktopApi>
