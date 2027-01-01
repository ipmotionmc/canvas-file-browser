# 插件提供的项目

插件可以带来一种新的项目。它在新建项目时出现，列在项目列表里，打开后由插件的界面占满工作区。第一个使用者是星汉多维表格。

内容存在一个文件夹里，对话的工作目录就是它。但它不按目录展示：没有文件列表和画布，项目就是插件的界面。要看文件夹，从菜单在 Finder 里打开。

## 清单

```json
{
  "id": "xinghan", "name": "星汉多维表格", "version": "0.1.0", "api": 1,
  "server": {
    "run": {
      "darwin-arm64": "bin/darwin-arm64/xinghan", "darwin-x64": "bin/darwin-x64/xinghan",
      "win32-x64": "bin/win32-x64/xinghan.exe", "linux-x64": "bin/linux-x64/xinghan"
    },
    "keep": true
  },
  "projects": [{
    "id": "base", "title": "星汉多维表格", "entry": "ui/index.html", "files": ["*.shing"], "create": "新建星汉多维表格",
    "tabs": "全部表格",
    "agent": { "guide": "agent/guide.md", "tools": "agent/tools.json" }
  }]
}
```

- `projects[].files`：项目的主文件。`create`：新建菜单里的名称，不写就只能打开已有的。新文件的后缀取第一个 `*.ext`。
- `projects[].about`：新建菜单里 `create` 下面的一句话，说存在哪里、需要什么，最多 40 字。
- `projects[].pick`：新建之前先打开的页面，用来选内容，例如云端已有的项目。见「先选内容再新建」。
- `projects[].tabs`：页面里有多项内容，每项开成工作区的一个标签。值是第一个标签的名称，那里由页面列出全部内容。见「标签」。
- `projects[].agent`：对话里的 Agent 怎样使用这种项目。`tools` 需要同时有 `server`。见「Agent」。
- `projects[].locales`：`title`、`create`、`about`、`tabs`、`examples` 的其他语言，例如 `{ "en": { "title": "Tables", "tabs": "All tables" } }`。
- `signIn`：要在系统浏览器里登录的网站，最多 3 个。见「登录网站」。
- `server`：本机程序，见下文。键是 `process.platform-process.arch`。一个包可以只带部分平台，当前平台没有时，插件说明原因，不启动。
- 两者互相独立：`server` 也可以给 `app` 和 `views` 用，`projects` 也可以不带 `server`。

权限点：`projects` 归入「打开项目里的文件」；`server` 归入「运行本机程序，不再受目录限制」；`keep` 归入「客户端打开期间一直在后台运行」；`signIn` 归入「在浏览器里登录它的网站」。

## 项目的标记

文件夹里的 `.bohu/project.json`：

```json
{ "version": 1, "plugin": "xinghan", "kind": "base", "file": "报价.shing" }
```

`plugin` 是插件编号，`file` 相对于项目文件夹，不能指向外面。标记跟着文件夹走，拷到别的电脑仍能认出来。没有装这个插件时，按普通文件夹打开，并提示需要哪个插件。

新建：系统的「存储为」窗口问名称和位置，宿主建立 `<位置>/<名称>/` 和标记。主文件由插件的程序在第一次打开时建立。打开已有的主文件：它所在的文件夹成为项目。

`.bohu/` 里还可能有插件的内容，例如多维表格的附件在 `.bohu/attachments/`。不要清理这个文件夹。

## 本机程序

宿主负责启动、转发和结束，一个插件只有一个进程，所有项目和所有设备共用。

| 环节 | 约定 |
| --- | --- |
| 环境变量 | `BOHU_SERVER=1`；`BOHU_DATA`：程序自己的可写目录；`BOHU_TOKEN`：64 位十六进制密钥，每次启动都不同；`BOHU_LOCALE`；`BOHU_KEY`：64 位十六进制密钥，每个插件一把，重启后不变，用来加密要保存的登录凭证 |
| 监听 | 只监听 `127.0.0.1`，端口用 0，由系统分配 |
| 就绪 | 向标准输出写一行 `BOHU_READY {"port":12345}`，30 秒内。其他输出进入活动记录 |
| 鉴权 | 每个请求都带 `X-Bohu-Token`，不符的一律 403，包括 WebSocket 升级 |
| 结束 | 标准输入关闭就是要结束：保存数据，5 秒内退出。宿主崩溃时标准输入也会关闭，所以各系统上都不会留下进程。超时会被强制结束 |
| 崩溃 | 有页面打开或 `keep` 时，隔 2、10、30、60 秒重启 |
| 启动时机 | 第一次打开页面时。`keep` 为真且项目列表里有这种项目时，客户端启动 5 秒后也会启动，此后一直运行。`keep` 为假时，最后一个页面关闭 5 分钟后结束 |

转发时宿主加上这些头，页面自己写的同名头会先被去掉。`Cookie`、`Authorization` 和 `Origin` 不转发。

| 头 | 内容 |
| --- | --- |
| `X-Bohu-Token` | 密钥 |
| `X-Bohu-Project` | 项目文件夹的绝对路径，经 `encodeURIComponent` |
| `X-Bohu-File` | 主文件的绝对路径，经 `encodeURIComponent`。文件可能还不存在 |
| `X-Bohu-Device` | `computer` 或 `phone` |

页面不知道密钥，也不能指定路径。程序必须只让一个请求访问它头里的那个项目。

## 页面

和其他插件页面一样在没有来源的沙箱里，`localStorage`、`IndexedDB`、cookie 和同源 Worker 都不可用，弹窗和直接下载被禁止。`bohu.js` 另外提供：

- `bohu.server.url(path)` → `http(s)` 地址，`bohu.server.socket(path)` → `ws(s)` 地址。引入 `bohu.js` 后立刻同步可用，不用等 `ready`。电脑和手机上都一样用。支持任意方法、流式响应、Range 和大文件上传。
- `bohu.ui.download(blob, name)`：把内容交给用户保存。
- `bohu.ready` 里的 `target` 是 `{ name, folder: true }`，`device`、`theme`、`locale` 不变。
- 外观变化仍是 `look` 事件。

### 登录网站

内容在网站上的插件，这样让用户登录，密码不经过唐伯虎和插件：

```js
const { url, state } = await start()          // 自己的程序：生成 state 和 PKCE，verifier 留在程序里
const back = await bohu.ui.signIn({ url, state })
if (back) await finish(back)                  // { code, state, redirect }，程序拿它换取凭证
```

1. `url` 里写 `{redirect}`，宿主换成 `http://127.0.0.1:<端口>/auth-callback`，只监听这台电脑，用一次就关。`url` 的网站必须在清单的 `signIn` 里，否则拒绝。
2. 宿主用系统的浏览器打开它，窗口里显示等待、复制地址、再打开一次和取消，最多等 10 分钟。
3. 网站带着 `code` 和原来的 `state` 回来。`state` 不符的不算。用户取消时返回 `null`。
4. `code` 会经过页面，单独没有用：换取凭证需要 verifier。凭证不要交给页面，用 `BOHU_KEY` 加密后存进 `BOHU_DATA`。

只能在电脑上登录。手机和同事的页面调用时会报错，页面应说明「请在电脑上登录」。

### 先选内容再新建

写了 `pick` 的项目，从「新建项目」选它时，窗口里先打开这个页面。它没有项目，所以请求不带 `X-Bohu-Project`。用户选好后：

```js
await bohu.projects.create({ name: '云端排期', content: JSON.stringify({ … }) })
```

系统的「存储为」窗口问放在哪里，名称已经填好。宿主建立文件夹，把 `content`（不超过 64 KB）写进主文件，然后打开项目。返回 `false` 表示用户取消，页面留在原处。主文件会被拷贝和发给别人，不要写进凭证。

别的插件用 `bohu.use` 选择数据放在哪里时，同样可以先选内容。

### 标签

清单里有 `tabs` 时，页面自己不画标签和内容列表，由唐伯虎画在工作区顶部，和文件、浏览器的标签排在一起。

- `bohu.tabs.set([{ id, name }])` → `{ id }`。告诉宿主现在有哪些内容，最多 500 项，内容增减、改名时再调一次。已经删除的内容，它的标签随之关闭。返回现在要显示的那一项，`null` 是第一个标签，也就是全部内容。没有打开过的项目从第一项开始。
- `bohu.tabs.open(id | null)`：打开或切到一项。
- `tab` 事件，值是 `{ id }`：用户换了标签，页面显示对应的内容。只有一个页面，切换时不会重新加载。

打开了哪些标签由宿主记住。手机上没有标签，顶部是标题和返回，用法不变。

电脑上工作区可能很窄：对话打开时常见 720 像素左右，用户最窄可以拖到 290。这时仍是鼠标和键盘，用 `bohu.ready` 里的 `device` 判断是不是手机，不要看宽度。

### Agent

项目里的对话和普通项目完全一样，工作目录是项目文件夹，只是没有画布的工具。`agent.examples` 是新会话里的几句示例，最多 3 句。

写了 `agent.tools` 就需要权限「让对话里的 Agent 使用它」（`agent`），关掉后对话里没有这些工具。

**用户眼前的内容**：`bohu.agent.context([{ id, text, label? }])`，最多 5 条，每条 `text` 不超过 4000 字。发送消息时一并交给 Agent，只作为资料。有 `label` 的显示在输入框上方，例如「已选 3 行」，用户可以去掉。变化时再调一次，传空数组表示没有。

**说明**：`agent/guide.md` 会加进 Agent 的提示词，只在这种项目的会话里，每一轮都有，所以保持简短，超过 8000 字的部分不要。它只讲怎样操作插件的内容。宿主会注明它来自插件，不改变用户的要求，也不代替用户同意。用户可以在插件详情的「给 Agent 的说明」里看到原文。

**工具**：`agent/tools.json` 列出工具：

```json
[{ "name": "update_rows", "title": "修改行", "description": "Change cells of existing rows…", "input": { "type": "object", "properties": {}, "additionalProperties": false } }]
```

`name` 用小写字母、数字和下划线，最多 30 位，Agent 看到的是 `<插件编号>_<name>`。`title` 显示在对话的步骤里。`input` 是 JSON Schema。

调用时宿主向程序发 `POST /bohu/agent/<name>`，带着和页面请求相同的头，内容是 `{ "input": {…} }`。程序在这个项目里执行，打开着的页面要立即看到变化。返回：

| 字段 | 内容 |
| --- | --- |
| `value` | 交给 Agent 的结果 |
| `note` | 步骤后面的说明，例如「镜头表，3 行」 |
| `images` | 图片，最多 8 张，JPEG 的 Base64。Agent 能看到，对话里也会显示 |
| `change` | 改动了内容时有：`{ "id", "text", "tab"? }`，例如 `{ "id": "c12", "text": "改了 3 行", "tab": "<内容编号>" }`。对话里据此显示撤销 |
| `confirm` | 需要用户先同意，什么也没有做：`{ "token", "title", "detail", "action"? }`，例如「删除 2 行？」和要删除的内容。`action` 是按钮上的字，例如「删除 2 行」，可以不写 |

用户同意后，宿主用同样的 `input` 再发一次，加上 `"confirmed": "<token>"`。`token` 只对当时看到的内容有效，内容变了就重新询问。出错时返回 4xx 和 `{ "error": { "message" } }`，原文交给 Agent。

**撤销**：`POST /bohu/agent/undo`，内容 `{ "id": "c12" }`，返回 `{ "change": { "id", "text" } }`，新的编号用来恢复。内容后来又被别人改过，撤销会覆盖时，返回 409 和原因，不做一半。

## 代码分工

| 位置 | 内容 |
| --- | --- |
| `src/core/plugins.ts` | 清单里的 `projects`、`server`，权限点 |
| `src/main/plugins/server.ts` | 程序的启动、就绪、重启和结束 |
| `src/main/plugins/gateway.ts` | 转发到程序，本机地址用一次性令牌 |
| `src/main/plugins/offers.ts`、`offered.ts` | 从签名清单安装和更新，可以安装哪些插件 |
| `src/main/plugins/projectAgent.ts` | 对话里的工具，询问和改动 |
| `src/main/browserReturn.ts` | 等浏览器登录后回来，和唐伯虎账号的登录共用 |
| `src/renderer/src/plugins/SignIn.tsx`、`PickProject.tsx` | 等待登录的窗口，新建前的选择页 |
| `src/main/projects.ts` | 项目列表（`用户数据/projects.json`）、标记、新建 |
| `src/renderer/src/projects/` | 新建项目的下拉、工作区里的插件界面和标签、改动的撤销 |

`PluginService` 提供给项目部分的接口：

```ts
projectKinds(): { key: string; plugin: string; kind: string; title: string; create?: string; files: string[]; suffix?: string }[]  // 已启用，且没有关掉「打开项目里的文件」
openProject(caller, { phone }): Promise<PluginPage>   // 当前打开的项目，PluginPage.project = true
```

`src/main/projects.ts` 提供给 `PluginService`：

```ts
mark(dir: string): Promise<{ plugin: string; kind: string; file: string } | undefined>   // 读 .bohu/project.json，已校验
uses(plugin: string): boolean   // 项目列表里有没有这种项目
```

## 打包、上传和安装

星汉自己的仓库负责构建和上传，唐伯虎只负责安装和更新，两边各发各的版本。

推送标签 `bohu-plugin-v<版本>` 时，星汉的 CI 构建全部平台、签名并上传到 `https://oss.zqyd.setbug.com/bohu/plugins/xinghan/`：

| 文件 | 内容 |
| --- | --- |
| `<版本>-<平台>.tgz` | 只含一个平台的插件文件夹，根目录是 `xinghan/`。上传后不再改变 |
| `index.json` | 签名的清单，最后上传 |

```json
{
  "kind": "bohu-plugin", "id": "xinghan", "serial": 3,
  "releases": [{
    "version": "0.1.0", "app": "0.1.10",
    "permissions": ["process", "background"], "opens": ["*.shing"],
    "platforms": {
      "darwin-arm64": { "size": 21000000, "sha256": "<压缩包>", "content": "<解压后的文件>" }
    }
  }],
  "signature": "<Ed25519，Base64>"
}
```

- `releases` 从新到旧，最多 10 个。`serial` 每次加一。`app` 是最低的唐伯虎版本。`permissions` 和 `opens` 与插件清单算出来的一致，安装前据此列出权限。
- `signature` 对去掉它之后的 `JSON.stringify` 结果签名。
- `content`：按下面的顺序遍历文件，依次把 `相对路径 + "\0"` 和文件内容的 SHA-256（32 字节原始值）送入一个 SHA-256，结果写成十六进制。每个文件夹里的项按名称的 UTF-16 码元从小到大排，遇到文件夹就进去。以 `.` 开头的跳过，不允许链接。路径用 `/`。与 `src/main/plugins/store.ts` 的 `contents` 相同。
- 压缩包是 ustar 加 gzip，只有普通文件，同样的内容总得到同样的字节，可参照 `scripts/release/pluginPackage.mjs` 的 `pack`。
- 签名用星汉插件自己的密钥，和唐伯虎更新、官方插件的密钥都分开。它只能签这一个插件。私钥放在星汉仓库 `release` 环境的 `BOHU_PLUGIN_PRIVATE_KEY`，公钥写进唐伯虎的[名单](plugin-releases.md#其他仓库的插件)。

唐伯虎在「插件」页提供安装。用户看过权限后才下载，装到 `用户数据/plugins/xinghan`。之后定期检查：权限和会打开的文件没有增加时自动更新，没有页面打开时才切换；增加时先询问。

## 界面

- 侧边栏的「新建项目」：没有这类插件时直接选文件夹，有的时候变成下拉：新建空白项目、打开已有的文件夹，然后每个插件一行，移上去展开二级菜单，里面是它的每个 `create` 和「打开已有的文件」。每一项下面有一句说明，取自 `about`（可以不写）。所以 `create` 要说清做什么，不用再写插件的名字，例如「新建本机表格」。插件详情里也有同样的「新建项目」。对话从项目旁边的加号开始。
- 插件的项目在列表里和普通项目一样，会话列在下面，只有图标是插件的。没有会话时只占一行。
- 会话属于项目，工作目录是项目的文件夹，记录也存在里面。
- 工作区顶部依次是第一个标签（全部内容）、打开的内容、浏览器和文件。没有目录、画布和搜索项目，右边的菜单里可以重新载入、在 Finder 中打开、查看插件详情。
- Agent 写出的文件开成标签。它用插件的工具做的改动列在这一轮的末尾，可以撤销和恢复。
- 手机上能打开列表里的插件项目，不能新建、安装和移除。底部是对话、插件的项目和更多。

## 验证

```sh
npm run build
node_modules/.bin/electron scripts/test-projects.cjs        # 安装、新建、打开、手机、更新
node_modules/.bin/electron scripts/test-project-agent.cjs   # 对话里的工具、撤销、询问、说明
node_modules/.bin/electron scripts/test-plugin-server.cjs   # 程序、转发、隔离、结束
node_modules/.bin/electron scripts/test-plugin-sign-in.cjs  # 登录网站、先选内容再新建
BOHU_TABLES_PLUGIN=<放着 .tgz 的文件夹> node_modules/.bin/electron scripts/test-tables-plugin.cjs   # 真正的多维表格
```

从源码运行（`npm run dev`）时也读取线上的清单。`BOHU_PLUGIN_OFFERS` 可以换成别的插件，格式见 `Offered`，这时不读线上的名单。`BOHU_PLUGIN_DIRECTORY` 换成别的名单，格式见 `OfferSource`。
