# 插件

插件可以有自己的界面，挂在侧边栏「插件」下面，也可以让特殊的文件或文件夹有自己的缩略图和查看、编辑方式。一个插件就是一个文件夹，包含 `plugin.json` 和一个 HTML 页面，不需要构建。

写插件的完整接口说明在 [src/core/plugins.ts](../src/core/plugins.ts) 的 `pluginGuide`（打开文件）和 `appStart`、`appTopics`（独立界面）。它们由接口表生成，Agent 构建插件时读到的是同一份。面向用户的文档在 [website/docs/plugin-apps.md](../website/docs/plugin-apps.md) 和 [write-plugin.md](../website/docs/write-plugin.md)。

## 能扩展什么

| 扩展点 | 清单字段 | 例子 |
| --- | --- | --- |
| 独立界面，挂在侧边栏 | `app` | 报价单、拍摄通告，见下文 |
| 打开某类文件 | `views[].files` | 字幕：`*.srt`，网页：`*.html` |
| 把文件夹当成一个整体，不再展开为画布 | `views[].folders`、`views[].folderWith` | 剪辑台：`*.cut` |
| 缩略图 | `views[].thumbnail` | 用页面绘制，或指定文件夹里的图片 |
| 新建菜单 | `views[].create` | 新建剪辑工程 |
| 自己的图标、配图和颜色 | `look` | 见下文 |
| 后台逻辑 | `main` | 调用 FFmpeg 导出 |
| 自带的本机程序 | `server` | 多维表格的服务，见下文 |
| 让一种文件夹成为项目，由插件的界面打开 | `projects` | 多维表格，见[插件提供的项目](plugin-projects.md) |
| 让对话操作打开的内容 | `views[].agent` | 剪辑台：按要求剪片。目前只对内置插件开放 |

剪辑工程这样的文件夹在画布、网格和列表里显示为一项，双击在标签页中打开。需要看里面的文件时，点「作为普通文件夹浏览」，之后可从右键菜单切回来。

## 独立界面

```json
{ "id": "shifts", "name": "拍摄通告", "version": "0.1.0", "api": 1,
  "main": "main.mjs", "app": { "entry": "ui/index.html", "background": true } }
```

它属于用户，不属于项目：放在 `用户数据/plugins/<编号>`，数据在 `用户数据/plugin-data/user.<编号>/files`，切换项目时继续运行。项目里的插件写 `app` 会提示有误。

| 部分 | 行为 |
| --- | --- |
| 侧边栏 | 点「插件」打开全部插件，点箭头展开。文件夹一出现就会列出，未确认的标「待确认」 |
| 界面 | 占满侧边栏右边。离开后保留，最多 5 个，有未保存修改的不会被收走 |
| 后台 | 每个插件一个进程，所有界面共用。默认按需启动，`background` 随客户端启动，意外退出后隔 2、10、30、60 秒重启 |
| 手机 | 列在「更多」里，和电脑共用数据和后台。`"phone": false` 时不列出。启用、停用、删除只能在电脑上 |
| 活动记录 | 打开、调用、写入、输出和报错，每个插件最近 500 条，存在 `用户数据/plugin-activity`，插件碰不到 |

### 源码、开发版和安装

| | 源码目录（`dev`） | 安装目录（`user`） |
| --- | --- | --- |
| 位置 | 用户选的任何地方，默认 `~/唐伯虎插件/<名称>` | `用户数据/plugins/<编号>` |
| 运行的内容 | `plugin.json` 所在的文件夹。先找 `plugin`、`dist`、`build`、`out`，再找根目录和三层以内的其他位置 | 点「安装」时的副本 |
| 数据 | `plugin-data/dev.<源码路径的散列>` | `plugin-data/user.<编号>` |
| 文件变化 | 直接生效。权限或会打开的文件增加时询问；有 `process` 权限的每次改动都询问，用户可以选择不再确认 | 重新确认，或再次安装 |

- 两者的键不同，同时运行，互不影响。`store.install` 先写到隐藏的临时文件夹再换过去，中途失败时原来的保留。
- 点「安装」先列出权限，更新时标出新增的。开发版里关掉的权限，安装后同样关着。
- 源码目录记在 `plugins-more.json` 的 `sources` 里。这个文件和 `plugins.json` 分开，旧版客户端保存时不会丢掉它。打开的项目如果是插件源码（`api` 为 1 且有 `app`），会以「待确认」列出，启用后才加入。
- 文件变化停下 1.2 秒后自动检查一次，结果写到源码目录的 `.bohu/dev/check.json`，活动写到 `log.txt`，说明写到 `guide.md`。这样在任何工具里运行的 Agent 都能调试，不需要接入客户端。
- 源码目录就是普通项目，对话、画布和文件都用现有的功能，会话系统不知道插件的存在。`bridge` 只按工作目录决定给哪些工具。界面右上角的「修改」把源码作为项目打开，只有自己开发的插件才有。插件本身没有会话。
- 开发版有一个本机地址，由 [src/main/plugins/devServer.ts](../src/main/plugins/devServer.ts) 提供：只监听 `127.0.0.1`，地址里的密钥由本机种子算出，重启后不变。页面仍在没有来源的沙箱里，`bohu.js` 发现自己没有被嵌入时，改用 HTTP 和事件流调用同一套接口，数据和后台与侧边栏里的相同。地址本身是一层外框，只允许装下这个插件，没有联网权限的页面因此不能靠跳转把内容带出去；内置浏览器直接打开里面的页面（`page/`），由 `leavesPlugin` 拦住跳转。写插件的对话因此可以直接用内置浏览器截图、点击和看控制台，不需要另外的截图功能。已安装的插件没有这个地址。
- 后台用 `notify` 弹系统通知，由 `PluginOptions.notify` 显示，不需要 `process` 权限，每分钟最多三条。

**对话不受影响。** 普通对话只多一个 `plugin_new` 工具和一行说明，用户要求写插件时，它打开填好的表单，不读取任何说明。编写插件的对话开始时只有必要的部分，后台、数据、联网、手机、外观各是一篇，用 `plugin_guide` 按需读取。`plugin_check` 用空数据在电脑和手机宽度下各打开一次，`plugin_log` 读取活动记录。`用户数据/plugins/README.md` 是完整说明，供其他 Agent 工具使用，每次启动时更新。

## 本机程序

`server` 带来一个编译好的程序，`app`、`views` 和 `projects` 的页面都能用。约定写在[插件提供的项目](plugin-projects.md)，写程序时照着它做。给 Agent 的说明是 `appTopics.server`。

```
页面 → bohu.server.url()/socket() → gateway.ts（或手机服务、浏览器版、开发版的地址）→ 程序
```

- 一个插件一个进程，由 [server.ts](../src/main/plugins/server.ts) 启动、重启和结束。替换旧版本时，等旧进程退出后才启动新的，它可能还占着数据库。
- 页面的一次性地址决定它属于哪个项目。转发时去掉页面写的 `X-Bohu-*`、`Cookie`、`Authorization`、`Origin` 和 `Referer`，再加上宿主自己的头。程序返回的 `Set-Cookie`、跨域头和安全策略也不会到浏览器，因为在手机上那是应用自己的地址。
- 双向都是流，不缓存，不限大小。页面关闭、切换项目或关掉权限时，还开着的请求和 WebSocket 立即断开。
- 程序没有运行时返回 503 和 `{ "error": 原因 }`。用户在插件里停止后，页面的请求不会把它带起来，重新打开页面或点「启动后台」才会。
- 可写目录是 `用户数据/plugin-data/<来源和编号>/server`，和 `files`、`storage` 分开。
- 状态和 `main` 合成一条，在 `plugins:status` 里，`plugins:backend` 同时作用于两者。
- `plugin_check` 用空文件夹另外启动一份，不碰正在使用的那个。
- 只认 `run` 里写明的文件，复制时只给它们加上可执行权限。整个包仍然不能超过 100 MB，多个系统的程序较大时请分开打包。

### 随应用一起发布

程序不进仓库。先在别处构建好插件，再执行：

```
npm run plugins:add -- <构建好的插件文件夹>                     # 这台电脑的系统
npm run plugins:add -- <构建好的插件文件夹> --platform win32-x64  # 要在这里打 Windows 安装包时
```

它只留下一个系统的程序，放在 `.cache/plugins/<系统>/<编号>`，之后的 `npm run build`、`mac:build`、`win:build` 和 `web:build` 都会带上。没有执行过时，构建和以前一样。

安装包里它在 `resources/plugins`，不在 asar 里，macOS 上和应用一起签名，直接从那里运行。启动时只看文件名和大小，不读取内容，也不复制。它随安装包更新：macOS 的增量更新只替换 asar，不会带来新版本的程序。第一次带上它，或更新它时，macOS 的发布清单要写 `force`，让用户下载完整的安装包。

## 主题、语言和皮肤

客户端把外观作为一份数据 `HostLook` 交给页面，定义在 [src/core/pluginLook.ts](../src/core/pluginLook.ts)：主题、语言、皮肤编号、动态效果和一组变量。任何一项改变时发送 `look` 事件，页面库更新变量、`data-theme`、`data-skin`、`data-motion` 和 `lang`，不重新载入。

- 变量按用途命名，皮肤只改变取值。要增加新的外观信息，在 `HostLook` 或 `lookTokens` 里加一项，在 `bridge.ts` 的 `pageLook` 里给出值，说明和官网文档会一起更新。已有的名称不删除、不改变含义。
- 后来增加的变量用 `:where(:root)` 写入，插件自己用了同名变量时以插件为准。
- `bohu.css` 是可选的基础样式，只使用变量，优先级为零。以后皮肤需要改变控件样式时，也从这里提供。
- `bohu.t({ "zh-CN": …, en: … })` 按当前语言取一种。清单里的 `locales` 翻译名称和说明。
- 旧插件使用的 `theme` 事件和七个颜色变量保持不变。

## 图标和配图

插件可以在 `plugin.json` 里写上自己的样子，三项都可以省略：

```json
"look": { "icon": "icon.svg", "cover": "cover.svg", "color": "#3f86c9" }
```

- `icon`：24×24，支持 SVG、PNG、WebP，最大 256 KB。用在插件页、插件标题栏，以及它打开的文件在标签页和列表里的图标。用 `currentColor` 画的 SVG 会跟随 `color` 和深浅主题，其他图片按原样显示。
- `cover`：插件页卡片上的配图，建议 900×400，支持 SVG、PNG、JPG、WebP，最大 2 MB。
- `color`：图标和卡片底色，形如 `#3f86c9`。

没有写的部分使用通用图标和主题色。让 Agent 写插件时，它会一并画好。

图片在插件启用之前就会显示，因此只当作图片处理：SVG 里的脚本、外部图片和字体都不会生效，也不能引用插件以外的文件。换图标和其他改动一样，会要求重新确认。

## 网页

双击 `*.html` 直接看到网页的样子，可以切换电脑、平板和手机宽度，点「源代码」查看和编辑。它引用的样式、脚本、图片和视频只要在项目里就会一起载入，修改后自动刷新。

网页里的脚本不一定可信，所以有两种状态，不会同时具备：

- **不联网**（默认）：脚本可以读取项目里的文件，但什么也传不出去。
- **联网**：可以使用网上的样式、字体和脚本，但读不到项目里其他文件的内容，图片等仍能显示。用到网上资源时会提示，选择按文件记在本机。

两种状态下，网页都不能修改文件，也碰不到工作台。指向项目内文件的新窗口链接会在工作台的标签页里打开，外部网站的链接只显示地址。

## 剪辑台

`*.cut` 文件夹是一个剪辑工程，双击打开多轨剪辑：转场、字幕、关键帧、调色、混音，导出 MP4。

![剪辑台](images/cut.png)

- 素材留在项目里原来的位置，工程只记录引用。移动或改名后会标出缺失，可以重新关联。
- 改动两三秒后自动保存。工程是普通文件，可以进 Git：`project.json` 是时间线，`media/` 记录素材引用，导出的结果在 `成片/`。
- 颜色跟随应用的外观。和对话并排、空间较窄时，自动收起两侧面板。
- 之前版本的 `timeline.json` 会在第一次打开时转换，原文件保留不动。

也可以在对话里说「按分镜表把镜头剪成一条片子，每段掐掉头尾半秒，加上口播字幕」。平时对话里只有一个通用工具和每个插件一行说明，提到剪辑时 Agent 才去读[剪辑说明](../plugins/cut/agent.md)，然后在打开的时间线上操作。一次要求可以一步撤销，也能接着手动改。已有的 Codex 会话在创建时就固定了工具，需要新建会话才能使用。

剪辑器基于 [FreeCut](https://github.com/walterlow/freecut)（MIT）。仓库里只有我们的改动，见 [vendor/freecut](../vendor/freecut/README.md)。

## 为其他插件提供预设

插件可以不带页面，只提供数据。目前 CSV 表格会读取「取材预设」，决定从一行里取哪些字段去生图、生视频：

```json
{ "id": "drama-draft", "name": "短剧", "version": "0.1.0", "api": 1,
  "presets": [{ "for": "table", "file": "presets/drama.json" }] }
```

```json
{ "name": "短剧", "default": true,
  "when": [["镜号"], ["画面与动作"]],
  "number": ["镜号"], "title": "短剧-",
  "image": { "prompt": ["画面与动作"], "add": ["景别", "情绪"] },
  "video": { "prompt": ["画面与动作"], "add": ["景别", "镜头运动", "对白", "音效"] },
  "duration": ["时长秒"], "ignore": ["视频文件"] }
```

`prompt` 按顺序取第一个有内容的字段，`add` 连同字段名写在后面。`when` 的每一组都要有一个字段存在才会列出。字段名不区分大小写，`*` 代表任意文字。启用插件后，勾选表格中的行就能选到它。项目里的预设排在前面，自带的「分镜预设」在 [plugins/table/presets](../plugins/table/presets/storyboard.json)。

其他插件也可以用 `presets.list()` 读取为自己提供的数据。

## 存放位置

| 位置 | 用途 | 启用方式 |
| --- | --- | --- |
| 仓库的 [plugins/](../plugins) | 内置插件，随客户端和浏览器版一起打包 | 默认启用，可停用 |
| `用户数据/plugin-runtime/cloud/<编号>/<版本>` | 内置插件单独发布的新版本，自动下载到本地，见[发布和更新](plugin-releases.md) | 沿用原来的启用状态 |
| `用户数据/plugins/<编号>` | 已安装的插件，所有项目可用 | 在「插件」中确认 |
| 任意源码目录 | 正在写的独立界面插件，以开发版运行 | 新建时自动启用，已有的在侧边栏确认 |
| `项目/.bohu/plugins/<编号>` | 随项目共享，Agent 构建的插件也在这里 | 在「插件」中确认 |
| `用户数据/plugin-data/<来源和编号>` | 插件自己的设置和可写目录。内置的是 `<编号>`，已安装的是 `user.<编号>`，以前就启用的沿用原来的 | |
| `用户数据/plugin-runtime/copies/<散列>` | 正在运行的副本，每次启动时清空 | |
| `文件所在文件夹/.canvas/plugins/<编号>` | 插件用 `settings` 接口为某个文件保存的设置，随文件夹一起带走 | |

编号相同时，项目优先于个人，个人优先于内置。新增内置插件只需把文件夹放进仓库的 `plugins/`，构建时自动带上，测试会检查清单是否完整。Agent 写好的插件也可以这样变成内置。

CSV 表格是内置插件 `table`，和其他插件一样在沙箱页面里运行，生图、生视频、引用到对话通过 `ui.compose`、`ui.reference` 等接口交给应用。停用后 CSV 以文本显示，也可以用自己的插件接管 `*.csv`。云端工作区还没有插件系统，仍用应用自带的表格。

插件和应用要用同一份代码时，在 `src/plugins/<编号>.ts` 里导出，运行 `npm run plugins:build` 打成插件里的一个脚本并一起提交，测试会检查它是不是最新的。内置插件可以在视图上写 `"bare": true`，不显示应用的标题栏，由页面自己提供工具栏。需要后台线程编解码或 WebGPU 的内置插件可以写 `"origin": true`，见下面的「隔离」。

## 让 Agent 写插件

点侧边栏「插件」下的「写一个插件」，选择独立界面或打开某类文件，说说想要什么。应用会建立一个可运行的起始插件，并在它的文件夹中开始一个新会话：

- Agent 只能写这个文件夹，可以读取项目里的真实文件作参考。
- 它有一个 `plugin_check` 工具，会检查清单、在应用中真正打开页面、启动后台，并返回报错和页面上的文字。
- 保存后，打开的标签自动重新载入。有未保存的修改时只提示，不会丢掉。
- 新插件没有任何额外权限。Agent 申请权限时，需要用户在「插件」中确认。

## 权限

插件能做的事都在 `permissionPoints`（[src/core/plugins.ts](../src/core/plugins.ts)）里，只有这一份。启用前的确认、安装、插件详情、「权限」页和官网文档都由它生成。

| 权限点 | 怎么申请 | 关掉以后 |
| --- | --- | --- |
| `files` 打开项目里的文件 | 写了 `views` 或 `projects` | 文件和项目用普通方式显示 |
| `project:read`、`project:write` | `permissions` | 只剩打开的那个文件。关掉读取时，修改也一起关掉 |
| `network` | `permissions` | 页面不能联网，也不能在浏览器里打开网页 |
| `backend` | 写了 `main` | 后台不启动，它的 `process` 和 `background` 随之无效 |
| `process` | `permissions`，或写了 `server` | 后台不能启动其他程序，本机程序不启动 |
| `background` | 写了 `app.background` 或 `server.keep` | 后台和本机程序只在页面用到时运行 |
| `notify` | 写了 `app` | 通知不显示，活动记录里会写明 |

- 「插件」页的「权限」按权限点列出用到它的插件，每个都能单独关掉，内置插件也一样。详情里有同样的开关。只能在电脑上操作。
- 关掉的项记在 `plugins-more.json` 的 `grants[键].denied`，插件更新后仍然有效。
- `PluginStore.running()` 交出的插件已经去掉关闭的部分，之后的代码不用再判断。其他地方用 `may(plugin, point)`，不要自己读清单。
- 关掉后，失去权限的页面和进程立即结束，再用剩下的权限打开。有未保存的修改时先询问。`background` 和 `notify` 不影响打开着的页面。
- Node 不能禁止进程联网，所以只关「访问网络」时，后台仍然可以联网，界面上写明了这一点。

增加权限点：在 `permissionPoints` 加一项，在 `pointsOf` 说明谁需要它，在 `granted`（store.ts）里去掉对应的能力。

## 隔离

**页面。** 每个打开的页面是没有来源的沙箱 iframe，读不到工作台、登录状态和本地存储，也不能联网或跳转到其他网址。它只能通过一次性地址和消息接口，访问用它打开的那个文件或文件夹。写入时可带上读取时的版本，避免覆盖别处的修改。客户端里每个页面有独立进程，死循环不会影响应用和其他插件。浏览器版的插件页面可能共用一个进程，但仍与工作台隔开。

**独立来源。** 后台线程里的编解码和 WebGPU 只对有来源的页面开放。写了 `origin` 的内置插件会得到一个只用一次的来源，和应用不同：客户端里是这个页面自己的地址，关闭后清除它存下的数据；浏览器版里是另一个本机端口。它仍然只能用上面的消息接口，不能联网，也碰不到工作台。项目和个人插件写了也不生效。

**后台。** 有 `main` 的插件在第一次调用时启动 Node 进程，每个打开的文件或文件夹一个。关闭标签、切换项目或空闲 1 分钟后结束，它启动的程序一并结束。1 分钟内崩溃 3 次会暂停启动。进程由 Node 权限模型限制，只能读写打开的内容、自己的数据目录和获准的项目目录，环境变量中不含密钥。

**本机程序。** 它和用户有一样的权限，不受目录限制，所以归入 `process`，每次改动都要确认，项目里的插件不能带来它。它的密钥每次启动都不同，页面不知道，也就不能绕过宿主直接访问它。环境变量只有系统需要的几个和用户目录，不含密钥。

**同意。** 项目和个人插件要用户看过权限和会打开的文件后才能运行。内容或权限变化后需要重新确认。在这台电脑上编写的除外：它们新增权限或会打开的文件时才询问，但能运行本机程序的每次改动都要确认，因为 Agent 改代码时不会逐条询问。插件不能包含链接。

**运行的就是确认过的。** 同意按内容的散列记录，运行时先复制一份并核对散列，页面和后台都来自这份副本。之后磁盘上的文件怎么变，隐藏文件写了什么，都不影响它。打开着的页面保留自己的版本，更新后仍能保存。

**缩略图。** 不用打开就会绘制，所以不能联网，也不能使用后台。只查看的视图，后台同样不能写入。

**数据。** 每个插件一个文件夹，按来源区分，编号相同也互不相见。删除插件时数据改名为 `<原名>.removed-<时间>` 留在原处，从同一份源码重新安装时恢复。

**清单里不认识的字段**会被忽略并在检查时提示，新插件因此能在旧客户端上运行。不认识的权限仍然是错误。需要新客户端时写 `requires`。这从包含本功能的版本开始，更早的客户端仍会提示清单有误。

## 代码结构

| 文件 | 职责 |
| --- | --- |
| [src/core/plugins.ts](../src/core/plugins.ts) | 清单格式、匹配规则、检查和接口表 |
| [src/main/plugins/store.ts](../src/main/plugins/store.ts) | 查找插件，记录用户同意的内容 |
| [src/main/plugins/copies.ts](../src/main/plugins/copies.ts) | 核对并保存正在运行的副本 |
| [src/main/plugins/cloud.ts](../src/main/plugins/cloud.ts) | 下载内置插件的新版本，决定从哪个文件夹运行 |
| [src/main/plugins/service.ts](../src/main/plugins/service.ts) | 打开页面、提供文件、缩略图和构建工具 |
| [src/main/plugins/files.ts](../src/main/plugins/files.ts) | 页面访问磁盘的唯一入口 |
| [src/main/plugins/process.ts](../src/main/plugins/process.ts) | 后台进程的启动、限制和回收 |
| [src/main/plugins/apps.ts](../src/main/plugins/apps.ts) | 独立界面共用的进程、常驻和重启 |
| [src/main/plugins/server.ts](../src/main/plugins/server.ts) | 本机程序的启动、就绪、重启和结束 |
| [src/main/plugins/gateway.ts](../src/main/plugins/gateway.ts) | 把页面的请求转发给本机程序，手机服务、浏览器版和开发版共用 |
| [src/main/plugins/activity.ts](../src/main/plugins/activity.ts) | 活动记录 |
| [src/main/plugins/devServer.ts](../src/main/plugins/devServer.ts) | 开发版的本机地址 |
| [src/core/pluginLook.ts](../src/core/pluginLook.ts) | 外观数据、变量和 `bohu.css` |
| [src/renderer/src/plugins](../src/renderer/src/plugins) | 标签页、消息通道、缩略图和管理界面 |

验证：`tests/plugins.test.mts`、`tests/pluginApps.test.mts`、`tests/pluginRights.test.mts`、`tests/pluginServer.test.mts`、`scripts/test-plugin-server.cjs`、`scripts/test-plugin-apps.cjs`、`tests/tablePlugin.test.mts`、`tests/pluginCloud.test.mts`、`scripts/test-plugin-cloud.cjs`、`scripts/test-plugins.cjs`、`scripts/test-cut.cjs`、`scripts/test-table.cjs`、`scripts/test-plugin-build.cjs`。设置 `BOHU_PAYLOAD` 可以对打包后的程序运行同样的测试。

## 目前没有

- 插件市场，以及项目和个人插件的在线安装和更新。安装就是复制文件夹。
- 项目和个人插件给对话增加能力，或改动画布本身。
- 独立界面读取项目里的文件。需要时由用户在界面里选择文件。
- 云端工作台和官网回放中的插件。
