# 插件扩展插件：扩展点

状态：第一步已实现（2027-01-01），第二、三步还是方案。没有做的地方都标明了。

一个插件可以声明扩展点，别的插件往里加东西。例如星汉多维表格声明「字段」，画板插件就能给表格加一种画板列。所有插件都在唐伯虎的一个池子里，安装、授权、更新、停用只有一套；谁扩展了谁，由唐伯虎按清单算出来，用到时才加载。

## 决定

1. **一个池子。** 不管来自官方、用户安装、项目还是正在写的，都由 `PluginStore` 管。星汉不再有自己的插件市场。
2. **扩展点归声明它的插件。** 编号是 `<插件编号>/<名称>`，例如 `xinghan/field`，别人占不了。
3. **只看清单。** 开放什么、扩展什么都写在 `plugin.json` 里，不在运行时注册。不运行任何代码就知道全部关系，能在安装前给用户看，也能检查。
4. **用到才加载。** 池子里只有清单。扩展的页面在用户打开那一格、那个文件时才创建。
5. **扩展的代码不进别人的页面。** 它在自己的沙箱里，有自己的地址，和扩展点之间只能发消息。
6. **唐伯虎不懂内容。** 它管发现、授权、隔离和接通。一个字段怎么存、消息说什么，由声明扩展点的插件定。
7. **缺了谁都不丢数据。** 扩展不在时，内容照样能看，并告诉用户装什么。

## 现在有什么

| 已有的 | 实际上是 | 和这个方案的关系 |
| --- | --- | --- |
| `views`、`projects`、`app` | 唐伯虎自己的扩展点 | 写法不变，内部按 `bohu/view` 等编号放进同一张表 |
| `presets: [{ "for": "table" }]` | 只有数据的扩展，校验写死在客户端 | 变成 `table/preset`，旧写法继续认 |
| `provides`、`uses` | 指名用某个插件的程序 | 保留。想用「任何一个能做这件事的」，用下面的「服务」 |
| 星汉的 `contributes`（字段、文件类型、表视图、菜单、自动化节点） | 完整的扩展点，但只认星汉自己的插件服务，那套服务要 Node | 换成本方案的扩展点，界面代码不用重写 |

星汉现在的两处做法不带过来：插件启动后再登记扩展；任何插件都能读项目里的全部表格。

## 清单

### 开放扩展点

```json
{
  "id": "xinghan",
  "points": [{
    "id": "field", "version": 1,
    "title": "字段",
    "data": "points/field.schema.json", "pages": true,
    "gives": "读写用到它的那一格，知道这一列的设置",
    "docs": "points/field.md"
  }]
}
```

| 字段 | 说明 |
| --- | --- |
| `version` | 整数。只有会让已有扩展不能用时才加一。加可选的内容不用加 |
| `data` | 扩展要写的数据的格式，JSON Schema 的一小部分（`src/core/dataFormat.ts`）。每次列出扩展时由唐伯虎核对。没有正则和引用：写扩展点的人不可信，而核对在主进程里，一个慢正则会让整个客户端停住 |
| `pages` | 为 `true` 时扩展可以带页面，名称和用途由扩展点的说明规定。不写就是只要数据 |
| `gives` | 扩展默认能得到什么。安装扩展时原文给用户看 |
| `docs` | 给写扩展的人和 Agent 看 |

### 扩展别人

```json
{
  "id": "xinghan-whiteboard", "name": "画板",
  "extends": [{
    "point": "xinghan/field", "version": 1, "id": "board", "title": "画板",
    "data": { "plugin": "xinghan.whiteboard", "typeKey": "board", "name": { "zh-CN": "画板", "en-US": "Whiteboard" }, "baseType": "text", "summaryPath": "$.summary", "editor": { "view": "field-editor" } },
    "pages": { "field-editor": "ui/index.html#/field" }
  }, {
    "point": "xinghan/file", "version": 1, "id": "board", "title": "画板",
    "data": { "plugin": "xinghan.whiteboard", "fileType": "xinghan.whiteboard::board", "name": "画板", "suffix": "board", "storage": "text", "page": "board" },
    "pages": { "board": "ui/index.html#/board" }
  }]
}
```

- `title`：在插件详情里显示。`data` 怎么写由扩展点规定。
- 可以只有 `extends`，没有 `app` 和 `views`。
- 更多的权限（`asks`，例如读取全部表格）等第二步有扩展点需要时再加。现在的扩展点都不给。
- 每个插件最多 64 项，每项的 `data` 不超过 64 KB。

## 三种扩展

| 种类 | 扩展带来 | 例子 |
| --- | --- | --- |
| **数据** | 一段 JSON | 取材预设、公式说明、剪辑模板 |
| **页面** | 在沙箱里打开的页面，和扩展点互发消息 | 画板字段、Excel 文件、日历视图 |
| **服务**（第三步） | 自己的程序，扩展点像 `bohu.use` 一样请求它 | 发消息：企业微信、飞书各是一个扩展，红娘工作台只管「发给这个人」 |

## 页面里怎么用

开放扩展点的一方：

```js
const list = await bohu.extensions.list('field')
// [{ key, plugin: { id, name, version, official }, id, title, version, data, pages }]
bohu.on('extensions', () => { … })              // 安装、停用、更新以后

const page = await bohu.extensions.open(key, 'editor', { context: { value, config } })
box.append(page.frame)                          // 或者自己建 iframe，指向 page.url
page.on('save', (value) => { … })
page.send('value', value)
page.close()

const more = await bohu.extensions.offers('field')      // 还没装的官方扩展
await bohu.extensions.install(more[0].id)              // 请用户安装，看过权限后决定
```

要编辑一份内容时，用整个窗口而不是自己页面里的一块：

```js
const dialog = await bohu.extensions.dialog(key, 'editor', {
  title: '画板', width: 1120, height: 680, context: { value },
  async user(what, id) {                                 // load、action、fill、close
    if (what === 'close' && (!dirty || await bohu.ui.confirm({ title: '放弃没有保存的修改吗？', action: '放弃', stay: '继续编辑' }))) dialog.close()
  },
})
dialog.set({ status: '未保存', tone: 'warn', actions: [{ id: 'save', label: '保存', primary: true }] })
```

扩展的一方：

```js
const { context, send, on } = await bohu.extension   // 不是作为扩展打开时是 null
send('save', value)
```

扩展的页面里能用 `bohu.storage`、`bohu.files`、`bohu.backend`、`bohu.log`、主题和语言，以及提示、复制和下载，用的是扩展自己的身份和数据。其余 `ui` 接口属于外面的插件。`pluginCalls` 里标了 `inside` 的就是。

星汉的扩展不用 `bohu.extension`：它们沿用星汉原来的消息格式，直接和外面的页面收发消息，只用到 `page.url`，以及弹窗的 `post` 和 `message`。

## 窗口正中的弹窗

插件的页面只占窗口的一块，画在自己页面里的弹窗不会在窗口正中，也盖不住侧边栏和对话。`extensions.dialog` 由唐伯虎来画：

- **唐伯虎管位置**：居中、大小、标题栏、按钮、铺满、变暗的背景。大小按 1440×900 的窗口写，窗口大就等比放大（最多 1.6 倍），窗口小就留出边。手机上占满屏幕。铺满时标题栏能拖动窗口，并让开系统的窗口按钮。
- **插件管内容**：什么时候开、按钮有哪些、能不能关。点关闭、按 Esc、点旁边、手机上按返回，都只是告诉插件「用户想关」。插件不调用 `close` 就一直开着，所以没存的内容不会丢。
- **扩展看不出区别**：同样的地址、沙箱和权限，`bohu.extension` 照用。
- **没有扩展的界面可开时**，例如没装插件的一列只能当文字改，用 `bohu.ui.editText({ title, text, note })`。同样的弹窗，里面是一个文本框，保存、取消、没存时的提问都由唐伯虎负责，插件只拿到保存的文字。
- 弹窗开着时插件有了新版本，先提示，不会直接重新载入。
- 只有正显示着的页面能开，一个页面最多同时开 4 个。插件的页面关掉或重新载入，它的弹窗跟着关。

页面框由唐伯虎的窗口来建，所以两个页面不再是父子，消息由窗口转交（`bridge.ts`）。有两种不能转，规则在 `mayPass`：扩展打招呼的消息里有它的密钥，不能给插件看到；让页面接上唐伯虎的消息只能来自窗口自己，不然插件就能冒充唐伯虎。弹窗的地址由主进程直接给窗口（`plugins:dialog`），不听页面说的，免得插件让窗口打开别的地址。

代码在 `src/core/pluginDialog.ts` 和 `src/renderer/src/plugins/PluginDialog.tsx`。

## 隔离

每打开一个扩展页面，唐伯虎发一个新的一次性地址，跟着外层页面一起失效。实现在 `PluginService.openInside`、`serve` 和 `bridge.ts` 的 `connectPage`。

```
唐伯虎窗口
 └ 星汉的页面        cfb://plugin-<甲>/
    └ 画板的页面     cfb://plugin-<乙>/<丙>/
```

- 甲只属于星汉。乙是星汉页面加载时就定好的一处，它打开的扩展都在下面，所以星汉的安全策略只需要放行乙。丙是这一次打开的扩展。手机上是同样的层次，写成路径。
- 扩展不知道甲，也就请求不到星汉的程序。
- 扩展和唐伯虎直接通信，不经过星汉。它和星汉之间是另一条单独的通道。
- 开放扩展点的页面不能再嵌入外部网站，即使它能联网：那个网站不受我们的策略约束，可以去读扩展的地址。
- 扩展的文件和程序不在丙下面，在另一个只有它知道的地址下面。
- 扩展凭一个密钥和唐伯虎相认。密钥写在只给它的 `bohu.js` 里，外层页面知道丙，但读不到密钥，所以不能冒充扩展去读它的数据。
- 页面都带 `Referrer-Policy: no-referrer`，扩展不会从来源里看到甲。
- 由扩展先打招呼，外层再给通道，不然页面还没准备好时发的消息会丢。

`scripts/test-plugin-extensions.cjs` 在客户端和同事的浏览器里各跑一遍：

| 扩展的页面 | 结果 |
| --- | --- |
| 读自己的文件 | 可以 |
| 读星汉的文件、读同时打开的另一个扩展、连网 | 被安全策略拦下 |
| 碰星汉的页面、碰唐伯虎的窗口、用浏览器存储 | 被沙箱拦下 |
| 和唐伯虎、和星汉互发消息 | 可以 |
| 星汉打开没有放行的地址 | 被安全策略拦下 |
| 星汉自己建一个页面冒充扩展 | 没有密钥，不理会 |

## 权限

- 权限点「扩展其他插件」（`extends`）。安装前写明扩展了谁、得到什么，文字来自扩展点的 `gives`。它和其他权限一样可以关掉。
- 扩展自己的权限照旧单独算。有「访问网络」的，说明里写明读到的内容可能被发出去。
- 扩展的页面不能再打开别的扩展，只有一层。
- 扩展了谁和权限一样要用户同意。更新后多扩展一处，会再问一次。
- 分享给同事的插件，只带上没有自己界面的扩展。有自己界面的往往有主人自己的数据，要单独分享。
- 一个页面里最多同时打开 24 个扩展的页面。

## 名字和冲突

表格里存着「这一列是谁的」，星汉的写法是 `xinghan.whiteboard:board`。桌面版、网页版和唐伯虎打开的是同一份数据，所以**这个写法不能变**，由扩展写在 `data.plugin` 里，唐伯虎只在 `list` 里说明它是不是官方的，认不认由星汉决定。

- `xinghan.` 开头的名字只认官方签名的插件，避免别人冒充。
- 两个插件写了同一个名字：官方的排在前面，只有第一个生效，另一个记在日志里。插件详情里还不显示这个原因。
- 写错格式的那一项不生效，同一个插件的其他项照常。原因写在插件详情里。

## 各种情况

| 情况 | 用户看到 |
| --- | --- |
| 装了画板，没装星汉 | 画板可以装，写明「需要星汉多维表格」，装上以后自动生效 |
| 表格里有画板列，没装画板 | 列照样显示摘要，只能看。双击格子时请用户安装，装好接着打开 |
| 停用、卸载画板 | 同上。停用的在双击格子时问要不要启用。已经打开的编辑窗口还能存完，但不能再用它自己的数据 |
| 画板更新 | 正在编辑的用旧版直到关闭，下次打开用新版 |
| 星汉把扩展点升到第 2 版 | 可以同时认 1 和 2。不再认 1 时，旧扩展写明「需要更新」 |
| 云端项目，同事没装 | 同事看到摘要，和星汉桌面版一样 |
| 手机、分享给同事的插件 | 扩展跟着外层插件一起能用。同事那里不包括有自己界面的扩展 |
| 扩展打不开、没有响应 | 只影响那个窗口，可以重试或关闭，表格不受影响 |

## 星汉开放哪些

| 扩展点 | 能得到 | 可以另外申请 | 现有的插件 |
| --- | --- | --- | --- |
| `xinghan/field` 字段 | 用到它的那一格、这一列的设置 | 读取全部表格（第二步） | Excel、画板、思维导图、Markdown、JSON |
| `xinghan/file` 文件类型 | 打开的那个文件，多人同时编辑 | 读取全部表格（第二步） | 同上 |
| `xinghan/view` 表视图（第二步） | 看这一张表 | 改这张表的格子、加行、删行，各一项 | 卡片视图 |
| `xinghan/action` 选中内容后的操作（第二步） | 选中的行或文字 | 改选中的内容 | 查重、选段翻译 |
| `xinghan/node` 自动化节点（第三步） | 这一步的输入 | — | JS 变换、AI 图片生成 |

不搬的：AI 助手、终端、Shell。前两样唐伯虎自己有，Shell 等于在电脑上运行任何命令。

**已有的界面不用重写。** 它们说的是星汉自己的那套消息，由星汉的页面照旧应答（`PluginIframeHost.vue`），唐伯虎只换了地址从哪里来。用一个小工具把星汉的 `plugin.json` 转成唐伯虎的清单，原来的放在 `xinghan/` 下面，同一份代码两边都能装。

五个官方插件都试过安装、编辑、保存、再打开，手机上也能改；同一个项目拿到桌面版接着改，内容一致。脚本是 `scripts/test-tables-extensions.cjs`，做法写在星汉的 `docs/architecture/BOHU_PLUGIN.md`「扩展」。云端项目试过一个手写的字段，包括附件和多人房间；五个官方的没有在云端逐个试。

编辑弹窗挂在整个窗口上。挂载点是星汉定的（`modalSurface.ts`）：桌面版和网页版没有登记，照旧画在自己页面里；唐伯虎版登记一个，转到 `extensions.dialog`。字段设置、筛选这些小浮层仍在表格里。

## 让 Agent 写一个

扩展点写了 `kit`，「让 Agent 写一个」里就多一个选项，例如「星汉多维表格 · 字段」。表格的「新增字段」列表底下、平时的对话里说「加一种评分列」，也会到这里。

`kit` 是提供方插件里的一个文件夹：

| | 内容 | 用在哪 |
| --- | --- | --- |
| `starter/` | 能直接运行的小例子。`{{name}}`、`{{id}}` 换成用户起的名字和编号 | 新的源码目录从它开始，不是空文件夹 |
| `try.html` | 提供方自己的一个页面，把正在写的那个扩展用起来 | 「试用」、`plugin_check`、给 Agent 的浏览器地址，三处是同一页 |

- **它属于被扩展的插件，不属于侧边栏**。只有 `extends` 的插件（`onlyAdds`）不在侧边栏「插件」下面列出，写的时候也不列。开发中的字段在表格「新增字段」里带「开发中」标记，在星汉的插件详情「扩展」一栏可以「继续开发」。
- **写的时候左边是对话，右边是试用页**（`projects/WrittenPage.tsx`），代码文件收在「看代码」后面。Agent 每次保存，试用页自动更新；用户正开着一格时先等着，关掉以后再更新（`try.html` 用 `bohu.ui.dirty` 说明正在用）。从哪个项目进来的，就有一个按钮回到哪里。
- **唐伯虎不懂表格**。一格怎么打开、交回的内容对不对，由 `try.html` 来演和核对，所以别的插件开放扩展点时，同样能让用户自己写。
- `try.html` 是试用：只看得到正在写的这一个扩展，数据单独放，碰不到用户的表格（`grant.app.only`）。检查时地址带 `#check`，数据是空的；它用 `bohu.ui.dirty` 说明自己还在忙，界面里的报错和文字一起进检查结果。
- 给 Agent 的说明是 `extendStart` 加上扩展点的 `docs`，来自装着的那个版本，所以和实际一致。
- 写的过程中，开发版已经在真的表格里生效。用户选了给谁加，就是同意了这一处；Agent 再多加一处，会停下来问。
- `bohu.extensions.write(扩展点)` 让提供方的页面直接打开这个表单。
- 浏览器里也能试：`devServer.ts` 为里层的页面留了同样的地址和密钥，外层读不到。

**Agent 填这种列**：扩展在 `data.agent` 里写明格子里存什么，建列时记进字段。表格工具把它作为 `format` 给 Agent，内容原样读写，并核对摘要在不在。没写的照旧只有摘要，不能写（画板、Excel）。

试过：Claude Code 写「评分」，Codex 写带列设置的「优先级」，都没有需要用户点同意的步骤，写完自己在浏览器里用过一遍。

## 代码在哪里

| 位置 | 内容 |
| --- | --- |
| `src/core/plugins.ts` | `points`、`extends`，权限点，`extensions.*` 接口 |
| `src/main/plugins/extensions.ts`（新） | 按扩展点算出名单，处理版本、格式和冲突。插件有变化时重算 |
| `src/main/plugins/service.ts` | 打开扩展页面：跟着外层页面的授权，地址和安全策略 |
| `src/main/plugins/page.ts` | `bohu.extensions`、`bohu.extension` |
| `src/renderer/src/plugins/` | `bridge.ts` 直接接住扩展页面的消息，`InstallExtension.tsx` 原地安装，`Extensions.tsx` 是详情里「扩展了谁、被谁扩展」 |
| 星汉 `tools/bohu-plugin/points/field/` | 字段的样板和试用页 |
| `src/core/pluginDialog.ts`、`PluginDialog.tsx` | 窗口正中的弹窗：大小、标题栏、哪些消息能转交 |
| `src/main/plugins/offered.ts` | 星汉的五个官方扩展，用星汉的密钥，每个有自己的清单。发布之前读不到清单，哪里都不显示 |
| `src/main/plugins/offers.ts` | 清单里可以写 `any`，只有界面的插件不分系统 |
| 星汉 `src/bohu/pluginHost.ts` | 换掉 `components/editor/plugins/pluginHost.ts`：名单、页面地址、页面能要什么 |

## 分三步

**第一步：打通（已完成）。** 唐伯虎的扩展点，数据和页面两种；星汉开放字段和文件类型；五个官方插件转过来，在星汉的插件详情和「加一列」里列出。`presets` 没有换：它只有 CSV 表格在用，挪到第三步。

**第二步：让用户自己写。** 分三批：
1. 字段（已完成）：「让 Agent 写一个」、试用页、Agent 填这种列，以前在星汉桌面版里写的字段用 `extensions.mjs --from` 搬过来。
2. 表视图：默认只看这张表，改格子、加行、删行各是一项权限。
3. 选中内容后的操作，以及申请读取全部表格。

**第三步：服务。** 扩展带程序，`presets` 换成同一套。红娘工作台的「发消息」改成扩展点，企业微信是其中一个实现；自动化节点用插件的 `main` 运行，不用星汉的 Node 服务。

## 参考了谁

| | 做法 | 我们 |
| --- | --- | --- |
| [Grafana](https://grafana.com/developers/plugin-tools/how-to-guides/ui-extensions/create-an-extension-point) | 插件可以声明扩展点，写在 `plugin.json`，编号带插件名和版本（`myorg-foo-app/toolbar/v1`）；没有写进清单的不生效 | 相同。版本单独写一个字段 |
| [JetBrains](https://plugins.jetbrains.com/docs/intellij/plugin-extension-points.html) | 插件声明扩展点，带插件编号；依赖可以是可选的；支持不重启就装卸，条件是每次用时重新列举、不留着旧的 | 全部可选，全部不用重启，名单每次重算 |
| [VS Code](https://code.visualstudio.com/api/references/contribution-points) | 扩展内容是清单里的 JSON。文档里没有让扩展给别的扩展开放扩展点的机制 | 只取「写在清单里」 |

三家的文档都没有说明扩展的代码和对方隔离。我们多了这一层，因为插件可能是 Agent 刚写的，也可能来自别人。

## 已经定的

1. 五个官方扩展默认不装，在「加一列」里列出来，点一下安装。
2. 字段插件只能碰自己那一格。桌面版星汉里任何插件都能读全部表格，那边不变。
3. 桌面版星汉的插件市场照旧。
