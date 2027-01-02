import type { Download } from './updates'
import { z } from 'zod'
import { dialogOptions, dialogState, textOptions } from './pluginDialog'
import { lookTokens } from './pluginLook'
import type { Locale } from './preferences'

/** Raised only when an existing plugin would stop working. */
export const PLUGIN_API = 1
export const pluginId = z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/, '编号只能用小写字母、数字和短横线，2–40 位')
const inside = z.string().min(1).max(200).refine((p) => !/[\\:\0]/.test(p) && p.split('/').every((s) => s && s !== '.' && s !== '..' && !s.startsWith('.')),
  '请使用插件内的相对路径')
const glob = z.string().min(1).max(80).regex(/^[^/\\]+$/, '按名称匹配，不含路径，例如 *.srt').refine((g) => /[^*?.]/.test(g), '匹配范围过大')
export const permissionLabels = {
  'project:read': '读取整个项目的文件',
  'project:write': '修改整个项目的文件',
  network: '访问网络',
  /** Implied by "signIn". */
  account: '在浏览器里登录它的网站',
  /** Implied by "uses". */
  plugins: '使用其他插件',
  /** Implied by "extends". */
  extends: '扩展其他插件',
  /** Asked for by "main", or implied by "server". */
  process: '运行本机程序，不再受目录限制',
  /** Implied by "main". Node cannot withhold the network from a process. */
  backend: '在独立进程里运行程序，可访问网络',
  /** Implied by "projects[].agent.tools". */
  agent: '让对话里的 Agent 使用它',
  /** Implied by "app.background" and "server.keep". */
  background: '客户端打开期间一直在后台运行',
} as const
export type PluginPermission = keyof typeof permissionLabels
/**
 * Everything a plugin can be stopped from doing, in the order it is shown. This is the one list: consent, the page
 * that shows which plugin may do what, the documentation and `may` below all go by it.
 */
export const permissionPoints = {
  files: { label: '打开项目里的文件', about: '按文件名打开项目里的文件，能看到内容，多数插件也能修改。关掉后，这些文件用普通方式显示。' },
  'project:read': { label: permissionLabels['project:read'], about: '不只是打开的那个文件，项目里的其他文件也能读到。' },
  'project:write': { label: permissionLabels['project:write'], about: '可以新建、修改和删除项目里的文件。' },
  network: { label: permissionLabels.network, about: '界面可以连接任何网站，它读到的内容也就可能被发送出去。' },
  account: { label: permissionLabels.account, about: '打开系统的浏览器，登录插件写明的网站。密码只在那个网站上填写，插件拿到的是登录凭证，用它读写你在那里的内容。' },
  plugins: { label: permissionLabels.plugins, about: '通过它列出的插件，读写你选择的那个项目，碰不到别的项目。具体能做什么由那个插件决定。' },
  extends: { label: permissionLabels.extends, about: '在它列出的插件里添加内容，例如给表格加一种列。它只能看到那个插件交给它的内容。' },
  backend: { label: permissionLabels.backend, about: '界面之外的程序，只能读写获准的文件夹。它总是可以联网，要让插件完全离线，这一项也要关掉。' },
  process: { label: permissionLabels.process, about: '它启动的程序和你有一样的权限，可以读写电脑上的任何文件。只留给完全信任的插件。' },
  agent: { label: permissionLabels.agent, about: '在它的项目里对话时，Agent 会读到它写的使用说明，可以查看和修改其中的内容。' },
  background: { label: permissionLabels.background, about: '关掉后，后台程序只在界面用到时运行。' },
  notify: { label: '发送系统通知', about: '每分钟最多三条，通知里写明是哪个插件。' },
} as const satisfies Record<PluginPermission | 'files' | 'notify', { label: string; about: string }>
export type PluginPoint = keyof typeof permissionPoints
/** Nothing is left of a point once all of these are off. */
const rests = (m: PluginManifest, point: PluginPoint): PluginPoint[] => point === 'project:write' ? ['project:read'] : point === 'process' ? m.server ? [] : ['backend'] : point === 'agent' ? ['process']
  : point === 'background' ? [...(m.app?.background ? ['backend' as const] : []), ...(m.server?.keep ? ['process' as const] : [])] : []

/** A program runs on one system and one kind of processor: process.platform and process.arch. */
export const serverTargets = { 'darwin-arm64': 'macOS（Apple 芯片）', 'darwin-x64': 'macOS（Intel）', 'win32-x64': 'Windows', 'win32-arm64': 'Windows（ARM）', 'linux-x64': 'Linux', 'linux-arm64': 'Linux（ARM）' } as const
export type ServerTarget = keyof typeof serverTargets

const view = z.strictObject({
  id: pluginId,
  title: z.string().min(1).max(40),
  entry: inside.regex(/\.html$/, '界面入口需为 .html 文件'),
  /** File names this view opens. */
  files: glob.array().max(20).optional(),
  /** Folder names shown as one item instead of a canvas area, such as *.cut */
  folders: glob.array().max(20).optional(),
  /** A folder that directly contains this file is treated the same way. */
  folderWith: z.string().max(80).regex(/^[^/\\.][^/\\]*$/, '填写文件名，例如 timeline.json').optional(),
  thumbnail: z.union([
    /** A page that draws the picture and calls bohu.thumbnail(). */
    z.strictObject({ entry: inside.regex(/\.html$/) }),
    /** A picture inside the folder. */
    z.strictObject({ file: inside }),
  ]).optional(),
  /** Offers "new" in the canvas menu. Needs a pattern like *.ext */
  create: z.string().min(1).max(20).optional(),
  readonly: z.literal(true).optional(),
  /** The page has its own toolbar and offers bohu.ui.plain(). Only honored for plugins shipped with the application. */
  bare: z.literal(true).optional(),
  /** Codecs, WebGPU and secure features inside workers need an origin. The page gets one of its own, used once. Same restriction as bare, and only where a page has a host of its own. */
  origin: z.literal(true).optional(),
  /** Lets a conversation work with an opened item. Only the short line is known beforehand, the guide is read when it is needed. */
  agent: z.strictObject({ use: z.string().min(1).max(120), guide: inside.regex(/\.md$/) }).optional(),
})
/** An extension point of a plugin, as others name it: the plugin and the point. */
const pointName = z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}\/[a-z0-9][a-z0-9-]{1,39}$/, '写成 插件编号/扩展点编号，例如 xinghan/field')
/** One page can hold several, told apart by what follows the #. */
const extensionPage = inside.regex(/\.html(#[\w./-]*)?$/, '界面需为 .html 文件，可以带 #')
/** Only on this computer may it be without encryption, for trying things out. */
const site = z.string().max(200).regex(/^(https:\/\/[a-z0-9.-]+(:\d+)?|http:\/\/127\.0\.0\.1:\d+)$/, '填写网站地址，例如 https://www.example.com')
const named = z.strictObject({ name: z.string().min(1).max(40).optional(), description: z.string().max(200).optional() })
const projectWords = z.strictObject({ title: z.string().min(1).max(40).optional(), create: z.string().min(1).max(40).optional(), about: z.string().min(1).max(80).optional(), tabs: z.string().min(1).max(40).optional(), examples: z.string().min(1).max(120).array().max(3).optional() })
export const pluginManifest = z.strictObject({
  id: pluginId,
  name: z.string().min(1).max(40),
  version: z.string().regex(/^\d+\.\d+\.\d+$/, '版本号形如 0.1.0'),
  description: z.string().max(200).optional(),
  /** How it looks in the list and beside its files. Every part is optional. */
  look: z.strictObject({
    icon: inside.regex(/\.(svg|png|webp)$/i, '图标需为 .svg、.png 或 .webp').optional(),
    cover: inside.regex(/\.(svg|png|jpe?g|webp)$/i, '配图需为 .svg、.png、.jpg 或 .webp').optional(),
    color: z.string().regex(/^#[0-9a-f]{6}$/i, '颜色形如 #3f86c9').optional(),
  }).optional(),
  /** Its name and description in other languages of the interface. */
  locales: z.strictObject({ en: named.optional(), 'zh-CN': named.optional(), 'zh-TW': named.optional() }).optional(),
  /** Systems it works on. Only for one that brings or starts programs of a system. */
  platforms: z.enum(['darwin', 'win32', 'linux']).array().min(1).optional(),
  /** The oldest application it works with. Older ones say so instead of failing somewhere. */
  requires: z.string().regex(/^\d+\.\d+\.\d+$/, '版本号形如 0.2.0').optional(),
  api: z.literal(PLUGIN_API),
  views: view.array().max(10).default([]),
  /** A page of its own below 插件 in the sidebar. It belongs to the user and to no project. */
  app: z.strictObject({
    entry: inside.regex(/\.html$/, '界面入口需为 .html 文件'),
    /** Its process starts with the client and is started again after a crash. Otherwise it runs while it is asked something. */
    background: z.literal(true).optional(),
    /** Written for a computer only. Phones do not list it. */
    phone: z.literal(false).optional(),
  }).optional(),
  /** Kinds of projects. A folder of such a kind opens in this page instead of the canvas. */
  projects: z.strictObject({
    id: pluginId, title: z.string().min(1).max(40), entry: inside.regex(/\.html$/, '界面入口需为 .html 文件'),
    /** Names of the main file. A new one gets the ending of the first pattern like *.ext */
    files: glob.array().min(1).max(20),
    /** Offers "new". Without it only what is there already can be opened. */
    create: z.string().min(1).max(20).optional(),
    /** Below that, in a few words: where it is kept, or what is needed for it. */
    about: z.string().min(1).max(40).optional(),
    /** What a new one is about is chosen in this page first, such as something that is in the cloud already. Its place on the disk comes after that. */
    pick: inside.regex(/\.html$/, '选择页需为 .html 文件').optional(),
    /** Its page has several things in it, and each opens in a tab of the workspace. This is the name of the first tab, with all of them. */
    tabs: z.string().min(1).max(20).optional(),
    /** How a conversation in such a project works with it. */
    agent: z.strictObject({
      /** Short, since it is there in every turn. */
      guide: inside.regex(/\.md$/).optional(),
      /** What the program can do for an agent, see projectTools. */
      tools: inside.regex(/\.json$/).optional(),
      /** Offered where a conversation begins. */
      examples: z.string().min(1).max(60).array().max(3).optional(),
    }).optional(),
    /** The same words in other languages of the interface. */
    locales: z.strictObject({ en: projectWords.optional(), 'zh-CN': projectWords.optional(), 'zh-TW': projectWords.optional() }).optional(),
  }).array().min(1).max(10).optional(),
  /** A native program that pages reach under bohu.server. One process serves every page, project and device. */
  server: z.strictObject({
    /** A package may name programs it does not contain. */
    run: z.strictObject({ 'darwin-arm64': inside.optional(), 'darwin-x64': inside.optional(), 'win32-x64': inside.optional(), 'win32-arm64': inside.optional(), 'linux-x64': inside.optional(), 'linux-arm64': inside.optional() } satisfies Record<ServerTarget, unknown>),
    /** Starts with the client and stays. Otherwise it ends some minutes after its last page. */
    keep: z.boolean().optional(),
  }).optional(),
  /** Websites it signs in to in the browser of the system. It opens no others there. */
  signIn: site.array().min(1).max(3).optional(),
  /** Its program may be used by other plugins, on a project the user chooses for them. What they can ask is up to the program. */
  provides: z.strictObject({ /** For the user, before another plugin may use it. */ about: z.string().min(1).max(60), /** For whoever writes such a plugin. */ docs: inside.regex(/\.md$/, '接口说明需为 .md 文件') }).optional(),
  /** Plugins whose programs its pages use. */
  uses: pluginId.array().min(1).max(5).optional(),
  /** Where other plugins can add something. What such an addition says, and what it is given, is up to this plugin. */
  points: z.strictObject({
    id: pluginId,
    /** Raised only when what was written for it would stop working. */
    version: z.number().int().min(1).max(999),
    title: z.string().min(1).max(20),
    /** A JSON Schema of what an extension says about itself. */
    data: inside.regex(/\.json$/, '数据格式需为 .json 文件').optional(),
    /** Extensions bring pages, shown inside a page of this plugin. */
    pages: z.literal(true).optional(),
    /** What an extension gets to see and change, for the user, before one is installed. */
    gives: z.string().min(1).max(80).optional(),
    /** For whoever writes an extension. */
    docs: inside.regex(/\.md$/, '说明需为 .md 文件').optional(),
    /** A folder for writing one here: `starter`, a small extension that works, and `try.html`, a page of this plugin that uses whatever is being written. */
    kit: inside.optional(),
  }).array().min(1).max(20).optional(),
  /** What it adds to other plugins. */
  extends: z.strictObject({
    point: pointName, version: z.number().int().min(1).max(999), id: pluginId,
    /** What the user calls it. */
    title: z.string().min(1).max(40).optional(),
    data: z.record(z.string(), z.unknown()).optional(),
    pages: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, '界面名称只能用小写字母、数字和短横线'), extensionPage).optional(),
  }).array().min(1).max(64).optional(),
  /** Data for another plugin that asks for it, such as ways to turn table rows into drafts. */
  presets: z.strictObject({ for: pluginId, file: inside.regex(/\.json$/, '预设需为 .json 文件') }).array().max(20).optional(),
  /** Optional logic, run in its own process. */
  main: inside.regex(/\.mjs$/, '后台入口需为 .mjs 文件').optional(),
  permissions: z.enum(['project:read', 'project:write', 'network', 'process']).array().max(4).optional(),
})
/** The file named by projects[].agent.tools. The names are given to agents behind the one of the plugin. */
export const projectTools = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/, '名称只能用小写字母、数字和下划线，最多 30 位'),
  /** For the user, in the steps of a conversation. */
  title: z.string().min(1).max(20),
  description: z.string().min(1).max(4000),
  /** A JSON Schema of an object. */
  input: z.looseObject({ type: z.literal('object') }),
}).array().min(1).max(40).refine((list) => new Set(list.map((t) => t.name)).size === list.length, '工具名称重复')
export type ProjectTool = z.infer<typeof projectTools>[number]
export type LookKind = 'icon' | 'cover'
export const lookLimits = { icon: 256 * 1024, cover: 2 * 1024 * 1024 } as const
/** The content decides, not the name. An SVG is only ever shown as a picture, where its scripts and links do nothing. */
export function isLook(path: string, bytes: Uint8Array) {
  // Bytes, not text: runtimes disagree about what latin1 is.
  const at = (from: number, ...expected: number[]) => expected.every((b, i) => bytes[from + i] === b), RIFF = [0x52, 0x49, 0x46, 0x46], WEBP = [0x57, 0x45, 0x42, 0x50]
  return /\.svg$/i.test(path) ? /<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 4096)))
    : /\.png$/i.test(path) ? at(0, 0x89, 0x50, 0x4e, 0x47) : /\.webp$/i.test(path) ? at(0, ...RIFF) && at(8, ...WEBP) : at(0, 0xff, 0xd8, 0xff)
}
export type PluginManifest = z.infer<typeof pluginManifest>
export type PluginView = PluginManifest['views'][number]
/** dev: runs from the folder with its source. What was installed from there is a plugin of its own, with data of its own. */
export type PluginScope = 'builtin' | 'user' | 'project' | 'dev'

/** Carried by a file, or by a folder that a plugin presents as one item. */
export interface EntryPlugin { key: string; view: string; name: string; folder?: true; picture?: true; version: string }

export interface PluginInfo {
  key: string
  id: string
  scope: PluginScope
  dir: string
  /** changed: enabled before, but its content or permissions are different now. */
  state: 'on' | 'off' | 'changed' | 'invalid'
  dev?: boolean
  /** Changes with its files. Tells whether the installed one is the same. */
  content?: string
  /** The folder it is written in. `dir` is the part of it that runs. */
  source?: string
  manifest?: PluginManifest
  permissions: PluginPermission[]
  /** File names of a project it opens. Agreed to like a permission. */
  opens: string[]
  problems: string[]
  /** What the user switched off again. It asks for these and does not get them. */
  denied: PluginPoint[]
  /** The source an installed one was copied from. */
  from?: string
  /** A newer version from the cloud that waits for an answer, because it wants these permissions in addition. */
  update?: { version: string; permissions: PluginPermission[] }
}
/**
 * waiting: nothing arrived yet. still: connected, and nothing comes any more. retrying: the connection was lost and is made
 * again. unpacking: all of it is here, and its files are checked and put in place.
 */
export interface PluginProgress extends Download { state: 'waiting' | 'downloading' | 'still' | 'retrying' | 'unpacking' }
/** A plugin that can be installed from here. */
export interface PluginOffer {
  id: string; name: string; about: string; color: string
  /** One of ours, published with our key. The others come from repositories of their own. */
  official?: true
  /** The user has it, and it is still to be fetched. */
  pending?: true
  icon?: string
  /** In other languages. The application knows the words of its own ones. */
  words?: { [locale in 'en' | 'zh-TW']?: { name: string; about: string } }
  installed: boolean
  /** The extension points it is made for. It is offered where those are, not among all plugins. */
  extends?: string[]
  version?: string; size?: number; permissions?: PluginPermission[]; opens?: string[]
  /** Why there is nothing to install: no list yet, a newer application is needed, or it does not run on this system. */
  unavailable?: 'offline' | 'update' | 'platform'
  /** On its way here. */
  progress?: PluginProgress
  problem?: string
  /** A newer version that wants more than the user agreed to. */
  asks?: { version: string; permissions: PluginPermission[]; opens: string[]; extends: string[] }
}
/** An opened page. The address works until the page is closed. */
/** Who has a page open: the user of this computer, also on a phone of theirs, or a colleague a plugin was shared with. */
export interface PluginUser { id: string; name: string; owner: boolean }
/** What a page gets when it wants to use another plugin. Before that the user may have something to choose or to install. */
export type PluginLoan = { state: 'ready'; name: string; project?: { name: string } } | { state: 'choose'; name: string; kinds: ProjectKind[] } | { state: 'missing' | 'off'; name: string }
/** A point of an installed plugin that the user can have something written for. */
export interface WritablePoint { point: string; /** The key of the plugin that has it. */ plugin: string; name: string; title: string; gives?: string }
/** Something another plugin adds to an extension point, for the plugin that has the point. */
export interface PluginExtension { key: string; plugin: { id: string; name: string; version: string; /** Signed by its publisher. Nobody else can pass as it. */ official: boolean; /** It runs from its source, and that is not what is installed: somebody is writing it. */ dev?: true }; id: string; version: number; title?: string; data: Record<string, unknown>; /** Names of its pages. */ pages: string[] }
/** One of ours that could be installed for a point. */
export interface PluginExtensionOffer { id: string; name: string; about: string; color: string; icon?: string; /** It is here and switched off. */ off?: true }
/** For the user: what one extension adds where, or why it does not. */
export interface ExtensionState { plugin: string; name: string; point: string; id: string; title?: string; /** Name of the plugin it is for, and of the point in it. */ to: { id: string; name: string; point: string; gives?: string }; state: 'on' | 'missing' | 'off' | 'version' | 'invalid'; problem?: string }
export interface PluginPage { me?: PluginUser; token: string; base: string; page: string; key: string; view: string; title: string; readonly: boolean; folder: boolean; bare?: boolean; origin?: boolean; name: string; path?: string; version: string; app?: true; /** It shows the open project, in place of the canvas. */ project?: true; /** It chooses what a new project is about. */ pick?: true; /** It is shown inside a page of another plugin. */ inside?: true; /** It may use the network, and so open websites. */ online?: true }
/** What the browser came back with. `redirect` is the address it came to, which the website wants to see again. */
export interface PluginSignIn { code: string; state: string; redirect: string }
/** What an enabled plugin can open as a project of its own. */
export interface ProjectKind { key: string; plugin: string; kind: string; title: string; create?: string; about?: string; /** It is chosen in a page first. */ pick?: true; files: string[]; suffix?: string; /** Name of the tab with everything in it. */ tabs?: string; examples?: string[]; locales?: Partial<Record<Locale, { title?: string; create?: string; about?: string; tabs?: string; examples?: string[] }>> }
/** One of the things in a plugin's project. */
export interface ProjectTab { id: string; name: string }
/** What the user has in front of them there, for the next message. With a label it is shown above the composer. */
export interface ProjectContext { id: string; text: string; label?: string }
export const requiredPermissions = (m: PluginManifest): PluginPermission[] => [...new Set([...(m.permissions ?? []), ...(m.main ? ['backend' as const] : []), ...(m.server ? ['process' as const] : []), ...(m.signIn ? ['account' as const] : []), ...(m.uses ? ['plugins' as const] : []), ...(m.extends ? ['extends' as const] : []), ...(m.projects?.some((p) => p.agent?.tools) ? ['agent' as const] : []), ...(m.app?.background || m.server?.keep ? ['background' as const] : [])])]

/** What it opens in every project, by name. Its page gets the content of such files. */
export const opensOf = (m: PluginManifest) => [...new Set([...m.views.flatMap((v) => [...(v.files ?? []), ...(v.folders ?? []).map((g) => g + '/'), ...(v.folderWith ? ['*/' + v.folderWith] : [])]), ...(m.projects ?? []).flatMap((p) => p.files)])]

/** It has nothing of its own to show. It belongs to the plugins it adds to, and that is where the user finds it. */
export const onlyAdds = (m?: PluginManifest) => !!m?.extends && !m.app && !m.projects && !m.views.length

/** The points of other plugins it adds something to. Agreed to like a permission. */
export const addsOf = (m: PluginManifest) => [...new Set(m.extends?.map((e) => e.point))]

/** The points a plugin asks for. Files and messages need no line in its manifest, since they follow from what it is. */
export function pointsOf(m?: PluginManifest): PluginPoint[] {
  if (!m) return []
  const asked: PluginPoint[] = [...requiredPermissions(m), ...(m.views.length || m.projects ? ['files' as const] : []), ...(m.app ? ['notify' as const] : [])]
  return (Object.keys(permissionPoints) as PluginPoint[]).filter((p) => asked.includes(p))
}
/** The point that has to be on first, when that one is off. */
export function heldBy({ manifest, denied }: Pick<PluginInfo, 'manifest' | 'denied'>, point: PluginPoint) {
  const asked = pointsOf(manifest), others = manifest ? rests(manifest, point).filter((p) => asked.includes(p)) : []
  return others.every((p) => denied.includes(p)) ? others[0] : undefined
}
/** Whether it asks for this and the user left it on. The only answer to "may it": nobody looks into the manifest for that. */
export const may = (plugin: Pick<PluginInfo, 'manifest' | 'denied'>, point: PluginPoint) => pointsOf(plugin.manifest).includes(point) && !plugin.denied.includes(point) && !heldBy(plugin, point)

/** What an application is doing right now, on this computer and on phones. */
export interface PluginStatus { pages: number; backend: 'off' | 'running' | 'waiting' | 'failed'; /** Since when it is so. */ since?: number; error?: string }
export type PluginActivityKind = 'open' | 'close' | 'call' | 'write' | 'log' | 'error' | 'start' | 'stop' | 'allow'
/** One line of what a plugin did. The same thing again shortly after counts up instead of adding a line. */
export interface PluginActivity { id: number; at: number; kind: PluginActivityKind; text: string; n?: number; ms?: number; phone?: true }

const patterns = new Map<string, RegExp>()
export function matchesName(pattern: string, name: string) {
  let test = patterns.get(pattern)
  if (!test) patterns.set(pattern, test = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.') + '$', 'i'))
  return test.test(name)
}
/** The extension a new item gets, or undefined when the view only recognizes existing ones. */
export const createSuffix = (v: Pick<PluginView, 'files' | 'folders'>) => (v.folders ?? v.files)?.map((g) => /^\*(\.[^*?]+)$/.exec(g)?.[1]).find(Boolean)

export const platformNames = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' } as const
/**
 * Every problem at once and in words, for the plugin list and for an agent writing one.
 * @param exists whether a path exists inside the plugin
 */
export function lintManifest(raw: unknown, exists: (path: string) => boolean): { manifest?: PluginManifest; problems: string[]; /** Does no harm here, but is probably not what was meant. */ warnings: string[] } {
  // A field that a later version of the application brings must not keep a plugin from running in this one. What a
  // plugin may do is never such a field: an unknown permission is a value that is not allowed, and stays a problem.
  const value: unknown = structuredClone(raw), warnings: string[] = []
  let parsed = pluginManifest.safeParse(value)
  for (let more = true; !parsed.success && more; parsed = pluginManifest.safeParse(value)) {
    more = false
    for (const issue of parsed.error.issues) if (issue.code === 'unrecognized_keys') {
      const at = issue.path.reduce<any>((v, key) => v?.[key as string], value)
      for (const key of issue.keys) if (at && delete at[key]) { more = true; warnings.push([...issue.path, key].join('.') + '：不认识的字段，会被忽略') }
    }
    if (!more) break
  }
  if (!parsed.success) return { problems: parsed.error.issues.map((i) => (i.path.join('.') || 'plugin.json') + '：' + i.message), warnings }
  const m = parsed.data, problems: string[] = []
  const need = (path: string, where: string) => { if (!exists(path)) problems.push(`${where}：找不到 ${path}`) }
  if (m.main) need(m.main, 'main')
  if (!m.views.length && !m.presets?.length && !m.app && !m.projects && !m.extends) problems.push('views：至少需要一个视图、app 或 projects，或者提供 extends 或 presets')
  if (m.app) {
    need(m.app.entry, 'app')
    if (m.app.background && !m.main) problems.push('app.background：需要同时填写 main')
    if (!m.views.length && !m.projects && m.permissions?.some((p) => p.startsWith('project:'))) problems.push('permissions：独立界面不属于任何项目，不能申请 project 权限')
  }
  if (new Set(m.projects?.map((p) => p.id)).size !== (m.projects?.length ?? 0)) problems.push('projects：编号重复')
  for (const p of m.projects ?? []) {
    need(p.entry, 'projects.' + p.id)
    if (p.create && !createSuffix(p)) problems.push('projects.' + p.id + '：create 需要形如 *.ext 的匹配规则')
    if (p.pick) { need(p.pick, 'projects.' + p.id + '.pick'); if (!p.create) problems.push('projects.' + p.id + '.pick：需要同时填写 create') }
    for (const file of [p.agent?.guide, p.agent?.tools]) if (file) need(file, 'projects.' + p.id + '.agent')
    if (p.agent?.tools && !m.server) problems.push('projects.' + p.id + '.agent.tools：需要同时填写 server')
  }
  if (m.server) {
    const programs = Object.values(m.server.run)
    if (!programs.length) problems.push('server.run：至少填写一个系统的程序，例如 "darwin-arm64": "bin/server"')
    else if (!programs.some((path) => path && exists(path))) problems.push('server.run：找不到 ' + programs.join('、'))
  }
  if (m.provides) {
    need(m.provides.docs, 'provides.docs')
    if (!m.server) problems.push('provides：需要同时填写 server')
  }
  if (new Set(m.points?.map((p) => p.id)).size !== (m.points?.length ?? 0)) problems.push('points：编号重复')
  for (const p of m.points ?? []) {
    const at = 'points.' + p.id
    for (const file of [p.data, p.docs, ...(p.kit ? [p.kit + '/starter/plugin.json', p.kit + '/try.html'] : [])]) if (file) need(file, at)
    if (p.kit && !p.docs) problems.push(at + '：有 kit 时需要写 docs，给写扩展的 Agent 看')
    if (p.pages && !p.gives) problems.push(at + '：有界面的扩展点需要写 gives，说明扩展能看到和修改什么')
  }
  const named = new Set<string>()
  for (const e of m.extends ?? []) {
    const at = 'extends.' + e.point + '.' + e.id
    if (named.has(at)) problems.push(at + '：编号重复')
    named.add(at)
    if (e.point.startsWith(m.id + '/')) problems.push(at + '：不能扩展自己')
    if (JSON.stringify(e.data ?? {}).length > 64 * 1024) problems.push(at + '：data 不能超过 64 KB')
    for (const page of Object.values(e.pages ?? {})) need(page.split('#')[0], at)
  }
  if (m.uses?.includes(m.id)) problems.push('uses：不用写自己，直接用 bohu.server')
  for (const p of m.presets ?? []) need(p.file, 'presets')
  for (const kind of ['icon', 'cover'] as const) if (m.look?.[kind]) need(m.look[kind], 'look.' + kind)
  if (new Set(m.views.map((v) => v.id)).size !== m.views.length) problems.push('views：视图编号重复')
  for (const v of m.views) {
    const at = 'views.' + v.id
    need(v.entry, at)
    if (v.thumbnail && 'entry' in v.thumbnail) need(v.thumbnail.entry, at + '.thumbnail')
    const folder = !!(v.folders?.length || v.folderWith)
    if (folder === !!v.files?.length) problems.push(at + '：files 与 folders（或 folderWith）需要二选一')
    if (v.thumbnail && 'file' in v.thumbnail && !folder) problems.push(at + '.thumbnail：file 只能用于文件夹，单个文件请用 entry')
    if (v.agent) need(v.agent.guide, at + '.agent')
    if (v.create && !createSuffix(v)) problems.push(at + '：create 需要形如 *.ext 的匹配规则')
  }
  return { manifest: m, problems, warnings }
}

/** The path is relative to the opened file or folder. A file view may leave it out. */
const path = z.string().max(1000)
const text = z.string().max(32 * 1024 * 1024)
const tabId = z.string().min(1).max(200)
const composed = z.strictObject({
  kind: z.enum(['image', 'video']), text: z.string().max(20_000), refs: z.string().max(1000).array().max(50), title: z.string().min(1).max(100),
  duration: z.number().optional(), aspectRatio: z.string().max(10).optional(), source: z.unknown().optional(),
})
export type ComposedDraft = z.infer<typeof composed>
/**
 * What a plugin page can ask for. One table validates the calls, builds the page library and documents it for agents.
 * Calls marked ui are answered by the window, the rest by the host. Those marked app also work in a page of its own,
 * where no file is open: `path` is then relative to the folder of the application. Those marked project need the page of
 * a project.
 */
export const pluginCalls = {
  'files.read': { app: true, inside: true, args: z.tuple([path.optional()]), doc: 'files.read(path?) → { text, revision, utf8 }。读取文本，也能识别 GBK。utf8 为 false 时写回会改变编码，应先征得用户同意。' },
  'files.write': { app: true, inside: true, args: z.tuple([path, z.union([text, z.strictObject({ base64: text })]), z.string().nullish()]),
    doc: 'files.write(path, text | { base64 }, revision?) → { revision }。整体写入，自动建立上级文件夹。传入读取时的 revision 可避免覆盖别处的修改，冲突时抛错；传 null 表示必须是新文件。' },
  'files.list': { app: true, inside: true, args: z.tuple([path.optional()]), doc: 'files.list(path?) → [{ name, path, folder, size, mtime }]。列出一层。' },
  'files.remove': { app: true, inside: true, args: z.tuple([path]), doc: 'files.remove(path)。删除当前文件夹里的一个文件。' },
  'project.media': { args: z.tuple([z.enum(['image', 'video', 'audio']).array().optional()]), doc: 'project.media(types?) → [{ name, path, type, size, mtime }]。项目里的媒体文件，最多 2000 个。需要 project:read。' },
  'project.find': { args: z.tuple([z.string().min(3).max(80).array().min(1).max(10)]), doc: 'project.find(["*.csv"]) → [{ name, path, size, mtime }]。按文件名查找整个项目，最多 2000 个。需要 project:read。' },
  'project.siblings': { args: z.tuple([]), doc: 'project.siblings() → [{ name, path, type, mtime, id, seed?, status? }]。与当前文件同一层的文件。seed 是图片、视频、音频节点的提示词摘要，status 是它的状态文字。需要 project:read。' },
  'storage.get': { app: true, inside: true, args: z.tuple([z.string().min(1).max(200)]), doc: 'storage.get(key) → 值或 null。插件自己的设置，不属于任何文件。' },
  'storage.set': { app: true, inside: true, args: z.tuple([z.string().min(1).max(200), z.unknown()]), doc: 'storage.set(key, value)。值需能转成 JSON，全部合计不超过 1 MB。' },
  'settings.get': { args: z.tuple([path.optional()]), doc: 'settings.get(path?) → { value, revision } 或 null。只和当前文件有关的设置，存在它旁边的隐藏目录里，复制文件夹时一起带走，不改动文件本身。path 用 project: 开头时读取另一个文件的设置，需要 project:read。' },
  'settings.set': { args: z.tuple([z.unknown(), z.string().nullish(), path.optional()]), doc: 'settings.set(value, revision?, path?) → { revision }。不超过 256 KB。传入读取时的 revision 可避免覆盖别处的修改，传 null 表示之前没有设置。修改另一个文件的设置需要 project:write，打开着它的页面会收到 settings 事件。' },
  'settings.lost': { args: z.tuple([]), doc: 'settings.lost() → [{ name, value }]。同一文件夹里，文件已经不在的设置，通常是文件改了名。' },
  'settings.adopt': { args: z.tuple([z.string().min(1).max(255)]), doc: 'settings.adopt(name) → { value, revision }。把 settings.lost() 里的一份设置转给当前文件。' },
  'presets.list': { args: z.tuple([]), doc: 'presets.list() → [{ id, plugin, value?, problem? }]。各个已启用插件为这个插件提供的预设。' },
  'backend.call': { app: true, inside: true, args: z.tuple([z.string().min(1).max(100), z.unknown().optional()]), doc: 'backend.call(method, params?)。调用 main 里导出的方法，首次调用时启动进程。' },
  'agent.ready': { args: z.tuple([]), doc: 'agent.serve({ 方法名: async (input, { cwd }) => 结果 })。让对话里的 Agent 调用这个页面，需要在 plugin.json 的视图里声明 agent，目前只对应用自带的插件开放。cwd 是对话所在的目录，相对于项目。' },
  'agent.answer': { args: z.tuple([z.string().uuid(), z.strictObject({ value: z.unknown().optional(), error: z.string().max(4000).optional() })]), doc: 'agent.answer(id, { value } | { error })。由 agent.serve 调用，一般不直接使用。' },
  'agent.context': { ui: true, project: true, args: z.tuple([z.strictObject({ id: z.string().min(1).max(40), text: z.string().min(1).max(4000), label: z.string().min(1).max(40).optional() }).array().max(5)]),
    doc: 'agent.context([{ id, text, label? }])。用户眼前的内容，下一条消息会一并交给 Agent，只作为资料。有 label 的显示在输入框上方，用户可以去掉。变化时再调一次。只能在项目界面里使用。' },
  'tabs.set': { ui: true, project: true, args: z.tuple([z.strictObject({ id: tabId, name: z.string().max(200) }).array().max(500)]),
    doc: 'tabs.set([{ id, name }]) → { id }。告诉工作区现在有哪些内容，每项可以开成一个标签。增减、改名时再调一次。返回现在要显示的一项，null 表示第一个标签，也就是全部内容。用户换标签时有 tab 事件，值是 { id }。需要在 plugin.json 里写 tabs，只能在项目界面里使用。' },
  'tabs.open': { ui: true, project: true, args: z.tuple([tabId.nullable()]), doc: 'tabs.open(id | null)。打开或切到一项，null 回到第一个标签。' },
  'plugins.use': { ui: true, app: true, args: z.tuple([pluginId, z.strictObject({ choose: z.boolean().optional() }).optional()]),
    doc: 'use(id, { choose }?) → { name, project, url(path), socket(path) }。使用另一个插件的程序，要在 plugin.json 的 uses 里写上它的编号。第一次会请用户选择或新建一个项目来放数据，之后记住；choose 为 true 时重新选。url 和 socket 与 bohu.server 用法相同，能请求什么见那个插件的接口说明。' },
  'extensions.list': { app: true, args: z.tuple([pluginId]), doc: 'extensions.list(扩展点编号) → [{ key, plugin: { id, name, version, official, dev? }, id, title, version, data, pages }]。dev 表示还在写，和装好的不一样。其他插件给自己的这个扩展点添加的内容，已按扩展点的格式核对过。有变化时触发 bohu.on("extensions")，重新读取。' },
  'extensions.open': { app: true, args: z.tuple([z.string().min(1).max(300), z.string().min(1).max(40)]),
    doc: 'extensions.open(key, 界面名称, { context }?) → { url, frame, attach(iframe), send(名称, 值), on(名称, 函数), close() }。打开扩展的一个界面：把 frame 放进自己的页面，或者把自己建的 iframe 交给 attach。context 是一开始就交给它的内容。扩展在自己的沙箱里，双方只能互发消息。用完要 close。' },
  'extensions.dialog': { ui: true, app: true, args: z.tuple([z.string().min(1).max(300), z.string().min(1).max(40), dialogOptions]),
    doc: 'extensions.dialog(key, 界面名称, { title, width?, height?, filled?, query?, context?, message?(data, ports), user?(what, value) }) → { id, post(data, transfer?), send(名称, 值), on(名称, 函数), set({ title?, status?, tone?: "warn" | "bad", actions?: [{ id, label, primary?, disabled? }] }), close() }。在整个应用窗口的正中打开扩展的一个界面，适合编辑一份内容，标题栏由唐伯虎画。宽高按 1440×900 的窗口来写。用户的操作交给 user：load 界面载入，action 点了某个按钮，fill 铺满或还原，close 想关掉。没有保存的内容先用 ui.confirm 问，再调用 close，不调用就一直开着。context、send、on 与 open 相同，post 和 message 直接收发 window 消息。' },
  'extensions.setDialog': { ui: true, app: true, args: z.tuple([z.string().max(100), dialogState]), doc: 'extensions.setDialog(id, 标题栏)。由 dialog 返回的 set 调用，一般不直接使用。' },
  'extensions.close': { app: true, args: z.tuple([z.string().max(100)]), doc: 'extensions.close(id)。由 open 和 dialog 返回的 close 调用，一般不直接使用。' },
  'extensions.offers': { app: true, args: z.tuple([pluginId]), doc: 'extensions.offers(扩展点编号) → [{ id, name, about, color, icon?, off? }]。可以为这个扩展点安装的官方插件，off 表示装了但停用着。' },
  'extensions.write': { ui: true, app: true, args: z.tuple([pluginId]), doc: 'extensions.write(扩展点编号)。打开「让 Agent 写一个」，并选好这个扩展点。扩展点要在 points 里写了 kit。只能在电脑上使用。' },
  'extensions.install': { ui: true, app: true, args: z.tuple([pluginId]), doc: 'extensions.install(id) → true | false。请用户安装或启用 extensions.offers 里的一个插件，用户看过权限后决定。只能在电脑上使用。' },
  'projects.create': { ui: true, app: true, pick: true, args: z.tuple([z.strictObject({ name: z.string().min(1).max(200), content: z.string().max(64 * 1024) })]),
    doc: 'projects.create({ name, content }) → true | false。只能在 projects[].pick 的页面里使用：请用户选择放在哪里，新建项目，把 content 写进主文件，然后打开它。用户取消时是 false。' },
  'ui.toast': { ui: true, app: true, inside: true, args: z.tuple([z.string().max(300), z.enum(['ok', 'bad']).optional()]), doc: 'ui.toast(text, "ok" | "bad")。显示一条提示。' },
  'ui.confirm': { ui: true, app: true, args: z.tuple([z.strictObject({ title: z.string().min(1).max(200), detail: z.string().max(2000).optional(), action: z.string().min(1).max(20), stay: z.string().min(1).max(20).optional(), safe: z.boolean().optional() })]),
    doc: 'ui.confirm({ title, detail?, action, stay?, safe? }) → true | false。请用户决定一件事，窗口中间会出现一个提问。action 是继续的按钮，stay 代替「取消」，safe 表示继续不会丢东西。' },
  'ui.editText': { ui: true, app: true, args: z.tuple([textOptions]),
    doc: 'ui.editText({ title, text, note?, readonly?, width?, height? }) → 保存的文字 | null。在整个应用窗口的正中编辑一段纯文本，保存、取消和没有保存时的提问都由唐伯虎负责，null 表示没有保存。' },
  'ui.dirty': { ui: true, app: true, args: z.tuple([z.boolean()]), doc: 'ui.dirty(true | false)。标记有未保存的修改，关闭标签前会提醒。' },
  'ui.copy': { ui: true, app: true, inside: true, args: z.tuple([z.string().max(1_000_000)]), doc: 'ui.copy(text)。复制到剪贴板。' },
  'ui.reference': { ui: true, args: z.tuple([z.string().max(100_000).optional()]), doc: 'ui.reference(text?)。把当前文件引用到对话输入框，可附带说明，由用户自己发送。' },
  'ui.compose': { ui: true, args: z.tuple([z.array(composed).min(1).max(20)]), doc: 'ui.compose([{ kind: "image" | "video", text, refs: ["project:…"], title, duration?, aspectRatio?, source? }])。打开创作面板并填好内容，由用户决定是否生成。多于一份时存成待生成的节点，需要 project:write。' },
  'ui.locate': { ui: true, args: z.tuple([path]), doc: 'ui.locate(path)。回到画布并定位到一个文件。' },
  'ui.browse': { ui: true, app: true, args: z.tuple([z.string().max(2000).regex(/^https?:\/\//i)]), doc: 'ui.browse(url)。在应用的浏览器标签中打开网页。需要 network 权限。' },
  'ui.signIn': { ui: true, app: true, args: z.tuple([z.strictObject({ url: z.string().max(4000), state: z.string().min(16).max(200) })]),
    doc: 'ui.signIn({ url, state }) → { code, state, redirect }。在系统的浏览器里登录 plugin.json 的 signIn 里写明的网站，用户同意后带着一次性的 code 回来，用户取消时是 null。url 里的 {redirect} 会换成接收结果的本机地址，路径是 /auth-callback。请用 PKCE，由自己的程序保管 verifier 并换取凭证，不要把凭证交给页面。只能在电脑上使用。' },
  'ui.plain': { ui: true, args: z.tuple([]), doc: 'ui.plain()。改用应用自带的方式显示当前文件，例如纯文本。' },
  'ui.open': { ui: true, args: z.tuple([path, z.strictObject({ record: z.string().min(1).max(1000) }).optional()]), doc: 'ui.open(path, { record }?)。在应用里打开当前文件夹中的文件，project: 路径同样可用。record 会作为 focus 事件交给打开它的插件，用来定位其中一条内容。' },
  'ui.export': { ui: true, app: true, only: true, args: z.tuple([path]), doc: 'ui.export(path)。把自己文件夹里的一个文件交给用户，由用户选择保存位置。先用 files.write 或 bohu.save 写好。' },
  'ui.download': { ui: true, app: true, inside: true, args: z.tuple([z.instanceof(Blob), z.string().min(1).max(200)]), doc: 'ui.download(blob, name)。把页面里生成的内容交给用户保存，例如导出的表格。手机上同样可用。' },
  'notify.show': { app: true, only: true, args: z.tuple([z.string().min(1).max(100), z.string().max(300).optional()]), doc: 'notify.show(title, text?)。弹出系统通知，点击后打开这个插件。每分钟最多三条。界面关着时请用后台的 notify。' },
  'log.write': { app: true, inside: true, args: z.tuple([z.string().min(1).max(2000)]), doc: 'log.write(text)。写进活动记录。报错会自动记录，不用重复写。' },
} satisfies Record<string, { args: z.ZodType; doc: string; ui?: true; app?: true; only?: true; project?: true; pick?: true; inside?: true }>
/** Calls of a page inside another plugin's page. It has its own data, and the rest of the window belongs to the other one. */
export const insideCall = (method: string) => Object.hasOwn(pluginCalls, method) && 'inside' in pluginCalls[method as PluginCall]
/** Calls a page of its own may use. The rest is about an opened file. */
export const appCall = (method: string) => Object.hasOwn(pluginCalls, method) && 'app' in pluginCalls[method as PluginCall]
export type PluginCall = keyof typeof pluginCalls

export const pluginGuide = `# 唐伯虎插件

一个插件是一个文件夹，至少包含 plugin.json 和一个 HTML 页面。不需要构建，直接写原生 HTML、CSS 和 JavaScript。不能从网络加载脚本，需要的库请放进插件文件夹。

## plugin.json

{
  "id": "subtitles", "name": "字幕", "version": "0.1.0", "api": ${PLUGIN_API},
  "views": [{
    "id": "main", "title": "字幕", "entry": "ui/index.html",
    "files": ["*.srt"],
    "thumbnail": { "entry": "ui/thumb.html" },
    "create": "新建字幕"
  }]
}

- files：按文件名匹配，打开时整个标签页交给这个视图。
- folders（如 ["*.cut"]）或 folderWith（如 "timeline.json"）：匹配的文件夹不再展开，在画布上显示为一个整体，打开后由视图渲染其中的内容。与 files 二选一。
- thumbnail：{ "entry": "ui/thumb.html" } 用页面绘制；文件夹也可用 { "file": "cover.jpg" } 指定其中的图片。
- create：在画布的新建菜单中增加一项，新文件或文件夹是空的，视图需要处理空内容。
- readonly：true 表示只查看。
- presets：为其他插件提供数据，例如 [{ "for": "table", "file": "presets/ad.json" }]。只提供预设时可以不写 views，也不需要页面。
- look：可选，插件自己的样子，例如 { "icon": "icon.svg", "cover": "cover.svg", "color": "#3f86c9" }，三项都可以省略。icon 是 24×24 的图标，最大 256 KB；用 currentColor 画的线条 SVG（粗细 2，圆头）会跟随插件颜色和深浅主题。cover 是插件页卡片上的配图，建议 900×400，最大 2 MB，用几个简单的色块画出它显示什么，浅色和深色背景下都要看得清，不要写小字。color 用于图标和卡片底色。SVG 里的脚本、外部图片和字体不会生效。新插件请一并画好图标和配图。
- main（如 "main.mjs"）：可选的后台程序，在独立进程中运行。只有页面做不到的事才需要，例如调用 ffmpeg。
- permissions：可选 project:read、project:write、network、process。只申请确实需要的，每多一项用户都要确认。用户也可以随时单独关掉一项，那时对应的接口会报错：说明缺少什么，其他功能照常可用。

## 页面

<script src="bohu.js"></script> 由应用提供，与页面放在同一级引用即可，不要自己创建。

const { target, theme, locale, readonly } = await bohu.ready
// target: { name, folder, path }，path 是项目内的相对路径，需要 project:read。theme: "light" | "dark"，切换时触发 bohu.on('theme')。
// 颜色使用 CSS 变量：--bg --panel --text --muted --line --accent --danger，会随主题变化。还有 --inset --hover --on-accent --radius --radius-small --shadow --font --font-mono --text-size。
// 可以引入 <link rel="stylesheet" href="bohu.css">，按钮和输入框就和应用一致。语言切换时触发 bohu.on('look')，bohu.t({ "zh-CN": "保存", en: "Save" }) 按当前语言返回。

${Object.entries(pluginCalls).filter(([name, c]) => !('only' in c) && !name.startsWith('extensions.')).map(([, c]) => c).map((c) => '- bohu.' + c.doc).join('\n')}
- bohu.url(path?)：文件地址，可用于 img、video、audio 和 fetch，支持拖动进度。同步返回。
- bohu.site("project:网页/index.html", { online? })：项目里一个网页的地址，放进 iframe 就能按原样显示，它引用的样式、脚本和图片也会载入。不联网时网页脚本可以读取项目文件，online 为 true 时可以联网但读不到本地文件的内容，需要 network 权限。
- bohu.thumb(path, 尺寸)：图片或视频的小图地址，用于列表和表格。没有小图时返回原图或 404。
- bohu.save(path, blob, 进度 => {})：写入任意大小的二进制文件，例如导出的视频。files.write 适合文本和小文件。
- bohu.on('change', () => {})：当前文件或文件夹被别处修改，应重新读取。
- bohu.on('related', path => {})：用 files.read 读过的 project: 文件有变化。
- bohu.on(名称, 数据 => {})：接收后台用 emit 发出的事件。

路径相对于打开的文件夹；文件视图里省略 path 就是当前文件，且只能访问这一个文件。有 project:read 时可用 "project:素材/a.mp4" 访问项目里的其他文件。

缩略图页面同样引入 bohu.js，画好后调用 bohu.thumbnail(canvas 或 SVG 字符串)，10 秒内必须完成，建议 640×400。

## CSV 表格的取材预设

表格插件（编号 table）用它决定从一行里取哪些字段去生图、生视频。文件内容：

{
  "name": "广告脚本", "default": true,
  "when": [["序号"], ["画面说明", "脚本"]],
  "number": ["序号"], "title": "广告-",
  "image": { "prompt": ["画面说明", "脚本"], "add": ["场景*", "光线"] },
  "video": { "prompt": ["脚本", "画面说明"], "add": ["运镜", "口播"] },
  "duration": ["时长"], "ratio": ["画幅"], "ignore": ["成片*"]
}

都是字段名，不区分大小写，* 代表任意文字。prompt 按顺序取第一个有内容的字段，add 会连同字段名写在后面。when 的每一组都要有一个字段存在才会列出。default 为 true 时，符合的表格默认使用它。ignore 里的附件不作为参考图。

## 后台 main.mjs

export default {
  methods: {
    async export({ name }, { target, project, data, emit, signal }) {
      // target：打开的文件或文件夹的绝对路径。project：项目绝对路径，没有权限时为 undefined。
      // data：插件自己的可写目录。emit('progress', 0.5) 发给页面。signal 在页面关闭时中止。
      return { ok: true }
    },
  },
}

只能读写 target、data 和获准的项目目录，访问其他位置会得到 ERR_ACCESS_DENIED。空闲 1 分钟后进程会结束，不要把状态只放在内存里。没有 npm 依赖时最可靠。有 process 权限时可用环境变量 BOHU_FFMPEG、BOHU_FFPROBE。

## 要求

- 处理空文件、格式错误和读取失败，给出可理解的提示，不要丢弃用户原有内容。
- 适配窄窗口和深色主题，按钮可用键盘操作。
- 不使用 alert、confirm、prompt、localStorage 和 cookie，它们在隔离环境中不可用。
- 修改后调用 plugin_check 检查，直到没有问题。
`

/**
 * What an agent has to know before it writes a page of its own. It stays short: each topic is read when it is needed.
 * Only the conversation that writes a plugin sees any of this.
 */
const appGuide = `# 唐伯虎插件：独立界面

插件是一个文件夹：plugin.json 加一个 HTML 页面。它挂在侧边栏「插件」下面，点开占满右侧，手机上也能打开。它属于用户，和项目无关。界面做成什么样由用户决定，可以直接写 HTML、CSS、JavaScript，也可以用任何框架和构建工具，构建结果用相对路径引用文件。脚本要放在插件里，不能从网络加载。

## plugin.json

{
  "id": "与文件夹同名", "name": "番茄钟", "version": "0.1.0", "api": ${PLUGIN_API},
  "description": "一句话说明",
  "look": { "icon": "icon.svg", "color": "#c2553a" },
  "app": { "entry": "ui/index.html" }
}

可选：requires（需要的最低客户端版本，如 "0.2.0"）、locales（其他语言的名称和说明，如 { "en": { "name": "Pomodoro" } }）、main（后台程序）、app.background（一直运行）、app.phone 为 false（不在手机上列出）、permissions（只有 network 和 process）。plugin_check 会指出不认识的字段。

## 页面

<script src="bohu.js"></script> 由应用提供，与页面同级引用，不要自己创建。

const { device } = await bohu.ready   // "computer" | "phone"

用户没有特别说时，外观和语言跟随应用，他们随时会改。想要自己的风格就自由发挥，下面这些都可以不用：
- 在自己的样式前引入 <link rel="stylesheet" href="bohu.css">，按钮、输入框、表格就和应用一致。主要按钮写 class="primary"，卡片写 class="card"。
- 跟随应用的颜色、圆角、字体变量：${Object.keys(lookTokens).map((t) => '--' + t).join(' ')}。用了它们，换主题和皮肤时不用再改。
- 文字写成 bohu.t({ "zh-CN": "保存", "zh-TW": "儲存", en: "Save" })，按当前语言返回一种。只有一种语言时直接写字符串。
- bohu.look 是当前的 { theme, locale, skin, motion, tokens }。变量会自动更新；用画布绘图或文字用了 bohu.t 时，在 bohu.on('look', 重画) 里更新。

${Object.entries(pluginCalls).filter(([name, c]) => 'app' in c && !name.startsWith('extensions.')).map(([, c]) => c).map((c) => '- bohu.' + c.doc).join('\n')}
- bohu.url(path)：自己文件夹里一个文件的地址，可用于 img、video、audio、fetch。
- bohu.save(path, blob, 进度 => {})：写入任意大小的文件。
- bohu.on('change', () => {})：文件被后台或另一台设备改了，重新读取。bohu.on('storage', () => {})：设置在别处改了。
- bohu.on(名称, 数据 => {})：后台用 emit 发来的事件。

files 的路径相对于这个插件自己的数据文件夹，第一次打开时是空的。读取不存在的文件会抛错。

## 注意

- 空数据、读取失败和断线都要有看得懂的提示。
- 按钮可用键盘操作。要在手机上用时适配窄屏，触摸目标不小于 40 像素。
- 不使用 alert、confirm、prompt、localStorage、cookie，它们在隔离环境里不可用。选择文件用 <input type="file">。
- 每次修改后调用 plugin_check，直到没有问题。页面会自动重新载入，用户就在旁边看着。

## 需要时再读

先判断是否用得到，再用 plugin_guide 读取对应的一篇：
{{topics}}
`

export const appTopics = {
  backend: { about: '后台程序：运行 Node 代码、定时任务、访问网络接口、调用本机程序', text: `# 后台程序

页面做不到时才需要。plugin.json 写 "main": "main.mjs"，用户要确认后才会运行。

export default {
  // 可选。进程启动时执行一次，适合定时任务和监听。
  // trial：为 true 时是检查用空数据另外启动的一份，不要占用固定端口，也不要对外发送。
  async start({ data, files, emit, notify, signal, trial }) {
    const timer = setInterval(() => emit('tick', Date.now()), 60_000)
    signal.addEventListener('abort', () => clearInterval(timer))
  },
  // 页面用 bohu.backend.call('方法名', 参数) 调用，返回值需能转成 JSON。
  methods: {
    async refresh({ city }, { files, data, emit, signal }) { return { ok: true } },
  },
}

- files：页面 files.* 用的同一个文件夹。data：后台自己的可写文件夹，页面看不到。其他位置会得到 ERR_ACCESS_DENIED。
- emit(名称, 数据)：发给这个插件打开着的所有页面，电脑和手机都会收到。没有页面打开时会丢掉，要保留的内容写进 files。
- notify(标题, 内容)：弹出系统通知，界面关着时也有效，不用申请权限。每分钟最多三条，用户可以关掉。
- console.log 和报错会进入活动记录。不要输出密钥。
- 整个插件只有一个进程，所有页面共用。

运行方式二选一：
- 默认：第一次调用时启动，空闲 1 分钟后结束。不要把状态只放在内存里。
- "app": { "background": true }：随客户端启动并一直运行，退出后自动重启。只在确实要在没打开页面时工作的插件里使用，用户会看到这项权限。

用户可以单独关掉「后台」「后台常驻」或「访问网络」。那时 backend.call 会报错，界面要说明缺少什么，其他功能照常可用。
代码保存后进程会自动重启。Node 自带的 fetch、fs、http 都能用，没有 npm 依赖时最可靠。监听端口时用 0，让系统分配。
要运行 ffmpeg 等本机程序，再申请 permissions: ["process"]，此时有环境变量 BOHU_FFMPEG、BOHU_FFPROBE。

同一份代码要在 macOS 和 Windows 上都能运行：
- 路径用 node:path 的 join，不要手写 / 或 ~，用户目录用 node:os 的 homedir()。读取文本时兼容 \\r\\n。
- 启动程序用 spawn(程序, [参数])，不要拼接 shell 命令，也不要假定有 sh、curl、open。确实不同的地方按 process.platform（"darwin"、"win32"）分别处理。
- 不要使用需要编译的 npm 包。必须自带程序时，每个系统各放一份。
- 收尾写在 signal 的 abort 里，约有 0.3 秒，不要监听 SIGTERM，Windows 上收不到。
- 只能支持一个系统时，在 plugin.json 写 "platforms": ["darwin"]，其他系统上会说明原因，不会启动。
` },
  data: { about: '数据：存什么、放在哪、多台设备同步、导入和导出', text: `# 数据

- 少量设置用 storage，合计不超过 1 MB。内容用 files，建议一个 JSON 文件，或每条记录一个文件。
- 电脑和手机可能同时打开。写入时带上读取得到的 revision，冲突会抛错，此时重新读取再合并。
  const { text, revision } = await bohu.files.read('list.json'); await bohu.files.write('list.json', 新内容, revision)
- 第一次使用时文件不存在：用 files.list() 判断，或捕获错误后当作空数据。新建时 revision 传 null。
- 收到 change 后重新读取。正在输入时不要覆盖输入框。
- 导入：<input type="file">，拖入文件也可以。导出：写到 files 后调用 ui.export(path)。
- 改数据格式时先读懂旧格式再转换，不要丢弃用户原有内容。
- plugin_check 使用临时的空数据，不会碰到用户的数据。
` },
  network: { about: '联网：页面直接访问，或由后台访问', text: `# 联网

- 页面：permissions 写 "network"，可以用 fetch 和图片地址访问 https。对方要允许跨域，页面没有来源，Origin 是 null。脚本仍然不能从网络加载。
- 后台：有 main 就能用 fetch，没有跨域限制，适合大多数接口。
- 接口需要密钥时，让用户在界面里填写并存进 storage，不要写进代码，也不要显示在日志里。
- 离线、超时和限流都要处理，保留上一次的结果并注明时间。
` },
  phone: { about: '手机：布局、触摸、断线', text: `# 手机

同一个页面在手机浏览器里打开，宽约 375 像素，数据和后台都在电脑上。

- 内容不要横向溢出，plugin_check 会提示手机宽度下的情况。底部操作留出 env(safe-area-inset-bottom)。
- 输入框字号不小于 16 像素，否则 iOS 会放大页面。不要依赖悬停和右键。
- 页面顶部已有返回和标题，不用再写一条标题栏。
- 锁屏或离开网络时调用会失败，提示后允许重试，不要丢掉输入。
- 只适合大屏幕时在 app 里写 "phone": false。
` },
  look: { about: '图标、配图，以及每个外观变量的用途', text: `# 外观

页面可用的变量，随主题和皮肤变化：
${Object.entries(lookTokens).map(([name, use]) => `- --${name}：${use}`).join('\n')}

bohu.css 里的规则优先级为零，自己写的样式总会生效。用户选了减少动态效果时，它会停掉动画。

插件自己的图标在 plugin.json 里：

"look": { "icon": "icon.svg", "cover": "cover.svg", "color": "#3f86c9" }，都可以省略。

- icon：24×24，最大 256 KB。线条 SVG 用 currentColor，粗细 2，圆头，会跟随插件颜色和深浅主题。
- cover：插件页卡片上的配图，建议 900×400，最大 2 MB。用几个简单色块画出它做什么，深浅背景下都要看得清，不写小字。
- color：图标和卡片底色。
- SVG 里的脚本、外部图片和字体不会生效。
` },
  uses: { about: '用别的插件存取数据，例如星汉多维表格；知道是谁在用；分享给同事', text: `# 用别的插件，和多人使用

要存成表格、要筛选关联、要几个人一起改时，不用自己写存储，用已经安装的插件。plugin.json 写 "uses": ["xinghan"]，用户会看到权限「使用其他插件」。

const db = await bohu.use('xinghan')
await fetch(db.url('…'), { method: 'POST', body })      // 能请求什么，看那个插件的接口说明
const ws = new WebSocket(db.socket('…'))

- 第一次使用时，窗口会请用户选择或新建一个项目来放数据，之后记住。db.project.name 是它的名字。bohu.use(id, { choose: true }) 重新选。
- 失败时抛出一句能直接给用户看的话，例如没有安装。把它显示出来，并提供「重试」。
- 页面关闭后地址失效。连接会断，例如对方更新时，断开后隔几秒重连，再重新读取。
- 需要的表和字段自己建：打开时检查，缺少就建，只增加，不改也不删用户已有的。记住编号，用户改了列名也能找到。

## 是谁

await bohu.ready 之后，bohu.me 是 { id, name, owner }。用户可以在界面右上角把这个插件分享给同事，同事用浏览器打开，和用户看同一份数据。

- owner 为 true 是这台电脑的主人。同事的 id 和 name 不变，可以记「谁负责」，但不要用它保密：能打开界面的人，都能通过它读到同样的数据。
- bohu.storage 不分人。只属于一个人的设置，把 bohu.me.id 写进键名。
- 别人会同时修改。收到变化就更新界面，保存时带上读取时的版本，冲突时重新读取，不要整份覆盖。
- 页面可能在普通浏览器或手机里打开，按窗口宽度布局。
` },
  extends: { about: '扩展别的插件，例如给表格加一种列；或者让别的插件扩展自己', text: `# 扩展

## 给别的插件添加内容

"extends": [{ "point": "插件编号/扩展点编号", "version": 1, "id": "board", "title": "画板", "data": {}, "pages": { "editor": "ui/index.html#/field" } }]

- 能扩展什么、data 怎么写、要哪些界面，看那个插件的说明：plugin_guide 的 topic 写 extends，plugin 写它的编号。version 是照着写的那一版扩展点。
- 只有 extends 的插件不需要 views 和 app。写错的那一项不生效，原因在插件详情里。
- 界面在那个插件的界面里打开，仍然有自己的沙箱，两边只能互发消息：

const { context, send, on } = await bohu.extension   // 不是这样打开时是 null
on('value', (value) => {})
send('save', value)

- 能用 bohu.storage、bohu.files、bohu.backend、bohu.ui.toast、copy、download 和 bohu.look，用的是自己的数据和权限。其他 ui 接口属于外面的插件。

## 让别的插件扩展自己

"points": [{ "id": "field", "version": 1, "title": "字段", "data": "points/field.schema.json", "pages": true, "gives": "读写用到它的那一格", "docs": "points/field.md" }]

- data 是 JSON Schema，唐伯虎先按它核对，不合格的不会出现在名单里。gives 在安装扩展前给用户看。会让已有扩展不能用时才把 version 加一。
${Object.entries(pluginCalls).filter(([name]) => name.startsWith('extensions.')).map(([, c]) => '- bohu.' + c.doc).join('\n')}
- 扩展可能随时被停用或卸载。名单只在用到时读，已经保存的内容要能在扩展不在时照样显示。
- 想让用户能写扩展，加上 "kit": "points/field"。这个文件夹里有 starter/（能直接运行的小例子，plugin.json 里写 extends 和 look，名称写 {{name}}，编号写 {{id}}）和 try.html（自己的一个页面，用 bohu.extensions.list 和 open 把正在写的扩展用起来）。检查时 try.html 的地址带 #check：自己把每个界面打开一遍，开始时调用 bohu.ui.dirty(true)，做完调用 bohu.ui.dirty(false)，不对的用 console.error 说明，页面上留下结果的文字。
` },
  server: { about: '本机程序和项目：自带编译好的程序，或让一种文件夹成为项目', text: `# 本机程序和项目

只在 main 做不到时使用，例如已有的 Go、Rust 服务。它不受目录限制，权限等同 process，用户要确认。

"server": { "run": { "darwin-arm64": "bin/server", "win32-x64": "bin/server.exe" }, "keep": true }

- 键是 process.platform 加 process.arch，可以只写部分系统。整个插件只有一个进程，所有页面、项目和设备共用。整个包不超过 100 MB。
- 环境变量：BOHU_DATA 是自己的可写目录，BOHU_TOKEN 是密钥，BOHU_LOCALE 是语言。其他用户环境变量不会带入。
- 只监听 127.0.0.1，端口用 0。30 秒内向标准输出写一行 BOHU_READY {"port":12345}，其他输出进入活动记录。
- 每个请求都要核对 X-Bohu-Token，不符时返回 403，WebSocket 也一样。
- 标准输入关闭就是要结束：保存数据，5 秒内退出。不要依赖信号。
- X-Bohu-Project 和 X-Bohu-File 是页面所在的项目和主文件，经 encodeURIComponent。只让这个请求访问它们。X-Bohu-Device 是 computer 或 phone。
- keep 为 true 时随客户端启动并一直运行，否则最后一个页面关闭 5 分钟后结束。意外退出后隔 2、10、30、60 秒重启。
- X-Bohu-User 是 owner 或一位同事的编号，X-Bohu-User-Name 是名字，经 encodeURIComponent。不要让同事得到主人在这台电脑上的权限。
- 写 "provides": { "about": "一句话", "docs": "api.md" } 后，别的插件也能用这个程序。它们的请求带 X-Bohu-From，项目由用户选择。

页面用 bohu.server.url(路径) 和 bohu.server.socket(路径) 取得地址，引入 bohu.js 后立刻可用，手机上也一样。支持任意方法、流式响应、Range、大文件上传、EventSource 和 WebSocket。程序没有运行时返回 503 和 { "error": 原因 }，提示后允许重试。

"projects": [{ "id": "base", "title": "星汉多维表格", "entry": "ui/index.html", "files": ["*.shing"], "create": "新建星汉多维表格" }]

一个项目是一个文件夹，打开后由这个页面占满工作区。files 是主文件的名称，create 出现在新建菜单里，主文件可能还不存在。target 是 { name, folder: true }，files.* 的路径相对于项目文件夹。这样的项目没有目录和画布。

项目里有多项内容时，在这一项里写 "tabs": "全部表格"。页面不画自己的标签，内容变化时调用 bohu.tabs.set([{ id, name }])，返回 { id } 是现在要显示的一项，null 是全部内容。bohu.tabs.open(id | null) 切换，用户切换时有 tab 事件 { id }。工作区可能只有 300 像素宽，用 device 判断是不是手机。

让对话里的 Agent 使用项目，写 "agent": { "guide": "agent/guide.md", "tools": "agent/tools.json", "examples": ["一句示例"] }。guide 会加进这种项目的会话，只写怎样操作内容，保持简短。tools 是 [{ "name": "add_rows", "title": "加行", "description": "…", "input": JSON Schema }]，由程序实现：POST /bohu/agent/<name>，内容是 { "input" }，返回 { "value", "note"?, "change"?: { "id", "text", "tab"? } }。需要用户同意的先不做，返回 { "confirm": { "token", "title", "detail", "action"? } }，同意后会再收到同样的 input 和 "confirmed": token。每个 change 都要能撤销：POST /bohu/agent/undo { "id" }，返回 { "change": { "id", "text" } }，后来被别处改过就返回 409 和 { "error": { "message" } }。bohu.agent.context([{ id, text, label? }]) 告诉 Agent 用户正在看什么、选中了什么。
` },
} as const
export type AppTopic = keyof typeof appTopics
/** The same for one that only adds something to another plugin. What it adds, and how, is told by that plugin. */
export const extendStart = (docs: string) => `# 唐伯虎插件：扩展别的插件

插件是一个文件夹：plugin.json 加 HTML 页面。这一个没有自己的界面，只给别的插件添加内容，写在 extends 里。

源码目录里已经有一份能运行的样板，在它的基础上改：plugin/plugin.json、plugin/icon.svg，和 plugin/ui/ 里的页面与脚本（从 plugin/ui/index.html 看起）。先读这几个文件，不用到别处找。

- 脚本要放在插件里，不能从网络加载。可以用任何框架和构建工具，构建结果用相对路径引用文件。
- 页面在沙箱里，没有来源：不使用 alert、confirm、prompt、localStorage、cookie。
- 引入 <script src="bohu.js"></script>（由应用提供，与页面同级引用，不要自己创建），报错才会出现在 plugin_check 里。还能用 bohu.t、bohu.look、bohu.storage、bohu.ui.toast。
- 引入 <link rel="stylesheet" href="bohu.css">，按钮、输入框就和应用一致。颜色用这些变量，会跟着主题变：${Object.keys(lookTokens).map((t) => '--' + t).join(' ')}。
- "look": { "icon": "icon.svg", "color": "#c2553a" } 是它在插件列表里的样子。
- 每次修改后调用 plugin_check，直到没有问题。用户在对话旁边就看着它的试用页，保存后自动更新。
- 开发版已经在那个插件里生效，用户可以直接在真实内容里用。用过以后，不要再改 id、extends 里的 id 和 data 里的编号：已经保存的内容靠它们找到这个插件。
- 已经保存过的内容格式变了时，要能读旧的。

${docs}
`
/** What a conversation that writes such a plugin starts with. */
export const appStart = appGuide.replace('{{topics}}', () => Object.entries(appTopics).map(([id, t]) => `- ${id}：${t.about}`).join('\n'))
/** All of it in one text, for agents outside of the application. */
export const appManual = appStart.replace(/## 需要时再读[\s\S]*$/, '') + Object.values(appTopics).map((t) => t.text).join('\n')
