# 插件提供的项目

插件可以带来一种新的项目。它在新建项目时出现，列在项目列表里，打开后由插件的界面占满工作区。第一个使用者是星汉多维表格。

一个项目始终是磁盘上的一个文件夹。对话、Git 和文件操作都照常可用，工作目录就是这个文件夹。

## 清单

```json
{
  "id": "xinghan", "name": "多维表格", "version": "0.1.0", "api": 1,
  "server": {
    "run": {
      "darwin-arm64": "bin/darwin-arm64/xinghan", "darwin-x64": "bin/darwin-x64/xinghan",
      "win32-x64": "bin/win32-x64/xinghan.exe", "linux-x64": "bin/linux-x64/xinghan"
    },
    "keep": true
  },
  "projects": [{ "id": "base", "title": "多维表格", "entry": "ui/index.html", "files": ["*.shing"], "create": "新建多维表格" }]
}
```

- `projects[].files`：项目的主文件。`create`：新建菜单里的名称，不写就只能打开已有的。新文件的后缀取第一个 `*.ext`。
- `server`：本机程序，见下文。键是 `process.platform-process.arch`。一个包可以只带部分平台，当前平台没有时，插件说明原因，不启动。
- 两者互相独立：`server` 也可以给 `app` 和 `views` 用，`projects` 也可以不带 `server`。

权限点：`projects` 归入「打开项目里的文件」；`server` 归入「运行本机程序，不再受目录限制」；`keep` 归入「客户端打开期间一直在后台运行」。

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
| 环境变量 | `BOHU_SERVER=1`；`BOHU_DATA`：程序自己的可写目录；`BOHU_TOKEN`：64 位十六进制密钥，每次启动都不同；`BOHU_LOCALE` |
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

## 代码分工

| 位置 | 内容 |
| --- | --- |
| `src/core/plugins.ts` | 清单里的 `projects`、`server`，权限点 |
| `src/main/plugins/server.ts` | 程序的启动、就绪、重启和结束 |
| `src/main/plugins/gateway.ts` | 转发到程序，本机地址用一次性令牌 |
| `src/main/plugins/offers.ts`、`offered.ts` | 从签名清单安装和更新，可以安装哪些插件 |
| `src/main/projects.ts` | 项目列表（`用户数据/projects.json`）、标记、新建 |
| `src/renderer/src/projects/` | 新建项目的下拉、工作区里的插件界面 |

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
- 签名用星汉插件自己的密钥，和唐伯虎更新、官方插件的密钥都分开。它只能签这一个插件。私钥放在星汉仓库 `release` 环境的 `BOHU_PLUGIN_PRIVATE_KEY`，公钥写进唐伯虎。

唐伯虎在「插件」页提供安装。用户看过权限后才下载，装到 `用户数据/plugins/xinghan`。之后定期检查：权限和会打开的文件没有增加时自动更新，没有页面打开时才切换；增加时先询问。

## 界面

- 侧边栏的「新建项目」：没有这类插件时直接选文件夹，有的时候变成下拉，选文件夹、插件的项目，或打开已有的主文件。对话从项目旁边的加号开始。
- 插件的项目在列表里只占一行，图标是插件的。里面有对话时可以展开。
- 打开后插件的界面占满工作区，旁边没有对话。左上角的按钮展开对话，右上角可以查看项目文件。
- 手机上能打开列表里的插件项目，不能新建、安装和移除。

## 验证

```sh
npm run build
node_modules/.bin/electron scripts/test-projects.cjs        # 安装、新建、打开、手机、更新
node_modules/.bin/electron scripts/test-plugin-server.cjs   # 程序、转发、隔离、结束
BOHU_TABLES_PLUGIN=<放着 .tgz 的文件夹> node_modules/.bin/electron scripts/test-tables-plugin.cjs   # 真正的多维表格
```

从源码运行（`npm run dev`）时也读取线上的清单。`BOHU_PLUGIN_OFFERS` 可以换成别的清单，格式见 `Offered`。
