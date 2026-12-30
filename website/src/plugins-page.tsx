import { type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { lookTokens } from '@core/pluginLook'
import { permissionLabels, pluginCalls } from '@core/plugins'
import { Account } from './account'
import * as code from './plugin-examples'
import { SiteFooter, SiteHeader } from './site/Chrome'
import desktop from './site/media/app-plugin.webp'
import phone from './site/media/app-plugin-phone.webp'
import '../../src/brand/favicon'
import './site/site.css'
import './styles/account.css'
import './styles/plugins.css'

const Code = ({ name, children }: { name: string; children: string }) => <figure className="code"><figcaption>{name}</figcaption><pre tabIndex={0}><code>{children}</code></pre></figure>
const Table = ({ head, rows }: { head: string[]; rows: ReactNode[][] }) => <div className="table" tabIndex={0}><table><thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
  <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => j ? <td key={j}>{cell}</td> : <th key={j} scope="row">{cell}</th>)}</tr>)}</tbody></table></div>

/** "files.read(path?) → { … }。说明" as the application words it for agents, split into the call and what it does. */
function described(doc: string) {
  const at = doc.indexOf('。')
  return [<code key="c">{'bohu.' + doc.slice(0, at)}</code>, doc.slice(at + 1)]
}
const calls = Object.values(pluginCalls).filter((c) => 'app' in c).map((c) => described(c.doc))

const sections: [id: string, title: string, body: ReactNode][] = [
  ['ask', '让 Agent 写', <>
    <p>不会写代码也可以。点侧边栏的「插件 → 写一个插件」，或者直接在对话里说「帮我写一个番茄钟插件」，确认表单后就开始。</p>
    <ol>
      <li>Agent 在单独的对话里编写，插件界面就在旁边，每次保存都会更新。原来的对话不会多出插件的说明和代码。</li>
      <li>它会自己检查：清单是否正确，电脑和手机宽度下能不能打开，后台能不能启动。</li>
      <li>需要联网或后台运行时，界面上会列出权限，你点「启用」后才生效。</li>
      <li>以后想改，打开插件点「修改」，接着原来的对话说就行。</li>
    </ol>
  </>],
  ['start', '自己写', <>
    <p>一个插件是一个文件夹，不需要构建。放进「用户数据/plugins/编号」，客户端会立即发现，在侧边栏确认后运行。同一位置有一份 <code>README.md</code>，其他 Agent 工具读它就能写。</p>
    <Table head={['系统', '位置']} rows={[['macOS', <code>~/Library/Application Support/canvas-file-browser/plugins/</code>], ['Windows', <code>%APPDATA%\canvas-file-browser\plugins\</code>]]} />
    <p>最小的插件只有两个文件。文件夹名称要和 <code>id</code> 一致，这里是 <code>shot-list</code>。</p>
    <Code name="plugin.json">{code.manifest}</Code>
    <Code name="ui/index.html">{code.page}</Code>
    <p><code>bohu.js</code> 和 <code>bohu.css</code> 由客户端提供，直接引用，不用自己准备。需要的其他库请放进文件夹，页面不能从网络加载脚本。</p>
  </>],
  ['load', '加载方式', <>
    <p>插件属于你，不属于任何项目。切换项目时，界面和后台都继续运行。</p>
    <Table head={['部分', '什么时候启动', '什么时候结束']} rows={[
      ['界面', '第一次点开', '关闭，或同时保留的界面超过 5 个。有未保存修改的会留下'],
      ['后台，默认', '页面第一次调用它', '空闲 1 分钟后'],
      [<>后台，<code>background</code></>, '客户端启动时', '客户端退出。意外退出会自动重启，多次失败后停下并说明原因'],
    ]} />
    <p>修改文件后，后台重启，界面重新载入。有未保存的内容时只提示，不会丢掉。</p>
  </>],
  ['backend', '后台程序', <>
    <p>页面做不到的事交给后台，例如定时任务、没有跨域限制的网络请求。它是单独的 Node 进程，崩溃不会影响客户端。同一个插件的所有界面共用一个进程。</p>
    <Code name="plugin.json">{code.backendManifest}</Code>
    <Code name="main.mjs">{code.backend}</Code>
    <ul>
      <li><code>files</code> 是页面 <code>files.*</code> 用的文件夹，<code>data</code> 是只有后台能看到的文件夹，其他位置不能读写。</li>
      <li><code>emit</code> 发出的事件，电脑和手机上打开的界面都会收到，用 <code>bohu.on(名称, …)</code> 接收。没有界面打开时事件会丢失，要保留的内容请写进文件。</li>
    </ul>
  </>],
  ['look', '主题、语言和皮肤', <>
    <p>外观由客户端统一决定。用户切换主题、皮肤、语言或字号时，打开着的插件马上跟着变，不用重新载入。只要用变量而不写死颜色，新皮肤也会自动适用。</p>
    <Table head={['变量', '用途']} rows={Object.entries(lookTokens).map(([name, use]) => [<code>{'--' + name}</code>, use])} />
    <p>引入 <code>bohu.css</code> 后，按钮、输入框和表格与客户端一致。它的规则优先级为零，你写的样式总会生效。主要按钮用 <code>class="primary"</code>，卡片用 <code>class="card"</code>。</p>
    <Code name="页面脚本">{code.look}</Code>
    <p>插件的名称也可以翻译，在 <code>plugin.json</code> 里写 <code>{'"locales": { "en": { "name": "Shot list" } }'}</code>。</p>
  </>],
  ['calls', '页面接口', <>
    <p>下面的接口都返回 Promise，出错时抛出可以直接显示给用户的说明。路径相对于插件自己的数据文件夹。</p>
    <Table head={['接口', '说明']} rows={calls} />
    <Table head={['其他', '说明']} rows={[
      [<code>await bohu.ready</code>, <>连接完成。返回值里的 <code>device</code> 是 <code>"computer"</code> 或 <code>"phone"</code></>],
      [<code>bohu.url(path)</code>, '文件的地址，可用于图片、音视频和 fetch'],
      [<code>bohu.save(path, blob, 进度)</code>, '写入任意大小的文件'],
      [<code>bohu.look</code>, '当前的主题、语言、皮肤和变量'],
      [<code>bohu.on('change' | 'storage' | 'look', …)</code>, '文件、设置或外观在别处改变了'],
    ]} />
    <p>页面在隔离环境里运行，<code>localStorage</code>、cookie、<code>alert</code> 和 <code>confirm</code> 不可用。选择文件用 <code>{'<input type="file">'}</code>。</p>
  </>],
  ['phone', '在手机上用', <>
    <div className="with-phone">
      <div>
        <p>开启「设置 → 手机访问」后，在手机的「更多」里就能看到已启用的插件。它们和电脑用同一份数据、同一个后台，一边修改，另一边会收到 <code>change</code>。</p>
        <ul>
          <li>按 375 像素宽设计，底部留出 <code>env(safe-area-inset-bottom)</code>。</li>
          <li>写入时带上读取得到的 <code>revision</code>，两边同时修改时不会互相覆盖。</li>
          <li>只适合大屏幕的插件，在 <code>app</code> 里写 <code>"phone": false</code>，手机上不会列出。</li>
          <li>启用、停用和删除只能在电脑上操作。</li>
        </ul>
      </div>
      <img src={phone} width="780" height="1100" loading="lazy" alt="手机上打开的拍摄通告插件" />
    </div>
  </>],
  ['permissions', '权限', <>
    <p>没有申请权限的插件，只能读写自己的数据。放进来的插件都要先确认，内容变化后会再次询问。Agent 在本机写的插件，只在权限增加时询问。</p>
    <Table head={['写法', '用户看到的说明']} rows={[
      [<code>"permissions": ["network"]</code>, permissionLabels.network],
      [<code>"main": "main.mjs"</code>, permissionLabels.backend],
      [<code>"background": true</code>, permissionLabels.background],
      [<code>"permissions": ["process"]</code>, permissionLabels.process],
    ]} />
    <p>后台进程能访问网络，<code>process</code> 还能运行本机程序，只启用你信任的插件。</p>
  </>],
  ['activity', '活动记录和排错', <>
    <p>插件右上角的「活动记录」列出打开、调用、写入、后台输出和报错，也会标出来自手机的操作。记录由客户端写入，插件改不了，只保存在这台电脑上，每个插件最近 500 条。</p>
    <Table head={['现象', '怎么处理']} rows={[
      ['侧边栏显示「有问题」', '点开查看原因，通常是 plugin.json 里多了字段，或引用的文件不存在'],
      ['显示「待确认」', '插件是新的，或内容、权限变了。点开确认'],
      ['后台已停止', '在活动记录里看报错，修正后从「更多 → 启动后台」重新启动'],
      ['让 Agent 修', '点「修改」并描述问题，它可以读取这份活动记录'],
    ]} />
    <p>删除插件会把它移到废纸篓，数据留在「用户数据/plugin-data/编号」。</p>
  </>],
]

function Plugins() {
  return <div className="plugins-page">
    <SiteHeader root="../" here="plugins"><Account /></SiteHeader>
    <main>
      <div className="lead"><h1>写插件</h1>
        <p>把常用的小工具做成插件，挂在唐伯虎的侧边栏里。它有自己的界面，可以带后台程序，手机上也能打开。你可以让 Agent 写，也可以自己写。</p></div>
      <img className="preview" src={desktop} width="2000" height="1394" alt="唐伯虎侧边栏的「插件」下面打开了拍摄通告，右侧是它的活动记录" />
      <div className="doc">
        <nav aria-label="本页内容"><ol>{sections.map(([id, title]) => <li key={id}><a href={'#' + id}>{title}</a></li>)}</ol></nav>
        <div>{sections.map(([id, title, body]) => <section key={id} id={id}><h2>{title}</h2>{body}</section>)}</div>
      </div>
    </main>
    <SiteFooter root="../" />
  </div>
}
createRoot(document.getElementById('root')!).render(<Plugins />)
