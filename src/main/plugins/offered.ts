import type { OwnPlugin } from './cloud'
import { pluginOrigin, pluginPublicKey } from './catalog'
import { placed, type Directory } from './directory'
import type { Offered, OfferSource } from './offers'

/** Ours, from the repository of the application. The list and the archives are on the CDN, see catalog.ts. */
export const own: OwnPlugin[] = [
  { id: 'cut', name: '剪辑台', about: '多轨剪辑：转场、字幕、关键帧、调色和混音，导出 MP4。素材留在原处，也可以在对话里让 Agent 来剪。基于开源软件 FreeCut。', color: '#d07a2c', had: ['project:read'] },
  { id: 'table', name: 'CSV 表格', about: '查看和编辑 CSV、TSV。自动识别字段类型，可从分镜行生成图片和视频。', color: '#1f8f76', had: ['project:read', 'project:write'] },
  { id: 'subtitles', name: '字幕', about: '查看和修改 SRT 字幕，检查时间重叠和语速。', color: '#7d77e4', had: [], drawn: true },
  { id: 'webpage', name: '网页', about: '直接显示 HTML 的样子，可切换电脑、平板和手机宽度。默认不联网，需要时可以允许。', color: '#3f86c9', had: ['project:read', 'network'] },
]

/** tools/bohu-plugin/public.pem in the repository of Xinghan. Each list names the one plugin it is about, so one key can sign several. */
const xinghanKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAVYBfUIhxHNGhMFkGLFD5PI6GzkTmrgLJfm6gXnoLtL0=
-----END PUBLIC KEY-----
`
/** release/public.pem in the repositories of the matchmaker and of IM. */
const matchmakerKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAQq5A5v1zeFjzQf0ESEK2o8cMIkSBdGrVjPwQKm6qfyo=
-----END PUBLIC KEY-----
`
/** What Xinghan itself publishes for its tables, from tools/bohu-plugin/extensions/list.json there. */
const forTables = (id: string, name: string, about: string, color: string, strokes: string, points = ['xinghan/field', 'xinghan/file']): Directory['plugins'][number] => ({
  id, name, about, color, extends: points, publicKey: xinghanKey,
  icon: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${strokes}</svg>`,
})

/**
 * Plugins from repositories of their own that can be installed from here. The application comes with this list and reads
 * the same one from the CDN, so adding a plugin takes no release of the application: change it here, raise the serial,
 * and publish it (docs/plugin-releases.md). Names in other languages belong in `words`, older applications do not know them.
 */
export const directory: Directory = { kind: 'bohu-plugin-offers', serial: 2, plugins: [{
  id: 'xinghan', name: '星汉多维表格', about: '像数据库一样管理内容的表格：多种字段、视图、筛选、公式和关联。', color: '#2f7cf6',
  // apps/editor-web/src/assets/brand-mark.svg there.
  icon: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="512" height="512" viewBox="0 0 100 100"><defs><path id="cell" d="M4 12C1.5 7.6 3 5 8 5H28C37 5 43.3 9.2 46.6 18.1Q47.2 19.9 46.8 22C44.3 36.6 38 43 25.2 46.3Q22.2 47.1 20.6 44.3Z"/><linearGradient id="azure" x1=".28" y1="0" x2=".72" y2="1"><stop stop-color="#3d9bff"/><stop offset="1" stop-color="#2563f7"/></linearGradient><linearGradient id="cyan" x1=".76" y1="0" x2=".24" y2="1"><stop stop-color="#22e3f0"/><stop offset="1" stop-color="#00b2ff"/></linearGradient><linearGradient id="indigo" x1=".28" y1="0" x2=".72" y2="1"><stop stop-color="#5a45f2"/><stop offset="1" stop-color="#3d1fc9"/></linearGradient><linearGradient id="blue" x1=".28" y1="0" x2=".72" y2="1"><stop stop-color="#1f86ff"/><stop offset="1" stop-color="#2a44e6"/></linearGradient></defs><use xlink:href="#cell" fill="url(#azure)"/><use xlink:href="#cell" fill="url(#cyan)" transform="translate(100 0) scale(-1 1)"/><use xlink:href="#cell" fill="url(#indigo)" transform="translate(0 100) scale(1 -1)"/><use xlink:href="#cell" fill="url(#blue)" transform="rotate(180 50 50)"/></svg>`,
  publicKey: xinghanKey,
},
forTables('xinghan-whiteboard', '画板', '在表格的一格里画图，也可以新建画板文件。手绘风格，适合示意图和头脑风暴。', '#d0632c', `<path d="M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z"/><rect x="3" y="14" width="7" height="7" rx="1"/><circle cx="17.5" cy="17.5" r="3.5"/>`),
forTables('xinghan-excel-field', 'Excel 文档', '一格里放一份 Excel：公式、样式、多个工作表，可以给整列设模版，也能导出。', '#1f8f5f', `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M8 13h2"/><path d="M14 13h2"/><path d="M8 17h2"/><path d="M14 17h2"/>`),
forTables('xinghan-mindmap', '思维导图', '一格里放一张思维导图，也可以新建导图文件。', '#b0489b', `<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>`),
forTables('xinghan-richtext-field', 'Markdown 与智能文档', '一格里写排好版的长文，支持图片、表格和附件，可以几个人同时编辑。', '#4a6fd4', `<path d="M13 21h8"/><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/>`),
forTables('xinghan-json-field', 'JSON', '一格里放 JSON，保存时检查格式，也用来打开 JSON 文件。', '#a07818', `<path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1"/><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1"/>`),
{
  // Only pages, its data is in a project of Xinghan. The client asks for that one when it is not there.
  id: 'matchmaker', name: '红娘工作台', about: '客户档案、推荐匹配、约会和回访、会员与收支。资料存在星汉多维表格里，可以几个人一起用。', color: '#2f7d63',
  words: {
    en: { name: 'Matchmaker', about: 'Clients, suggested matches, dates and follow-ups, memberships and money. Kept in Xinghan Tables, for several people at once. In Chinese.' },
    'zh-TW': { name: '紅娘工作台', about: '客戶檔案、推薦配對、約會和回訪、會員與收支。資料存在星漢多維表格裡，可以幾個人一起用。' },
  },
  icon: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#2f7d63" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="9" cy="10.5" r="2.2"/><path d="M5.8 16.2c.5-1.7 1.7-2.6 3.2-2.6s2.7.9 3.2 2.6"/><path d="M15 9.5h3.2M15 13h3.2"/></svg>`,
  publicKey: matchmakerKey,
}, {
  // Only for Windows: the program that it reaches WeCom through is there only.
  id: 'im', name: 'IM', about: '收发企业微信消息。需要 Windows 和第三方软件「微灵」，账号有被限制的风险。还能看联系人、记下聊天，红娘工作台也用它和客户沟通。', color: '#1f8f5f',
  words: {
    en: { name: 'IM', about: 'WeCom messages. Needs Windows and Weiling, a third-party program, and WeCom may restrict the account. Also contacts and chats, and Matchmaker uses it. In Chinese.' },
    'zh-TW': { name: 'IM', about: '收發企業微信訊息。需要 Windows 和第三方軟體「微靈」，帳號有被限制的風險。還能看聯絡人、記下聊天，紅娘工作台也用它和客戶溝通。' },
  },
  // plugin/icon.svg there.
  icon: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#1f8f5f" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 13.5H8l-4 3.2V6.5A2 2 0 0 1 6 4.5h8.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2Z"/><path d="M19.3 9.5A1.8 1.8 0 0 1 20.5 11.2v8.8l-3.3-2.6h-5.4a2 2 0 0 1-1.8-1.1"/></svg>`,
  publicKey: matchmakerKey,
}] }
export const offered: Offered[] = placed(directory, pluginOrigin)
export const offersFrom: OfferSource = { origin: pluginOrigin, publicKey: pluginPublicKey, serial: directory.serial, reserved: own.map((p) => p.id) }
