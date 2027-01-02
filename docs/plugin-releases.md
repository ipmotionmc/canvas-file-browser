# 官方插件的发布和更新

官方插件（剪辑台 `cut`、CSV 表格 `table`、字幕 `subtitles`、网页 `webpage`）不在安装包里。用户在「插件」页看过权限后安装，之后自动更新。它们单独发布，不用发客户端版本。

插件能做什么、怎么写，见 [plugins.md](plugins.md)。

## 要点

- 插件从本地磁盘运行。网络只用来安装和检查新版本，断网时照常使用已安装的。
- 沙箱、权限和消息接口与其他插件相同。独立来源（`origin`）、无标题栏（`bare`）和对话工具（`agent`）只给官方插件。
- 官方插件的依据是签名：只有插件密钥签名的清单才有效，只运行摘要与清单一致的文件。编号相同或在清单里写了这些字段都没有用，个人和项目插件不会因此得到它们。
- 没有官方插件时，文件用普通方式打开，`*.cut` 是普通文件夹，并提示可以安装哪个插件。

## 从源码运行和浏览器版

| 方式 | 官方插件从哪来 |
| --- | --- |
| 安装的客户端、`npm run dev`、`npm start` | 线上清单，在「插件」页安装 |
| `BOHU_LOCAL_PLUGINS=1 npm run dev` | 仓库的 `plugins/`，全部可用，不联网。开发官方插件时使用，改动后重新启动 |
| 浏览器版（`npm run web`） | 仓库的 `plugins/`，构建时带上，全部可用 |
| `scripts/test-*.cjs` | 测试自己指定的本机清单，不访问线上。见 [scripts/own-plugins.cjs](../scripts/own-plugins.cjs) |

浏览器版自带插件，因为它不能安装插件（安装和删除只能在客户端里做），而且总是从源码构建，没有安装包要减小。它和客户端共用数据目录，插件的数据和启用状态是同一份，不改变客户端里装了哪些。

## 发布一个插件

1. 修改 `plugins/<编号>`，提高 `plugin.json` 里的 `version`，合并到 main。
2. 检查并打包，不上传：

   ```sh
   npm run plugins:publish -- cut --dry-run
   ```

3. 在真实客户端里验证，见「验证」。
4. 给合并后的提交打标签并推送，CI 测试、打包、签名、上传：

   ```sh
   git tag plugin-cut-v1.1.0 && git push origin plugin-cut-v1.1.0
   ```

   标签里的版本要和 `plugin.json` 一致。几个插件一起发布时，把标签打在同一个提交上，每次运行会补上这个提交上所有还没发布的插件。一次最多推送三个标签，再多 GitHub 不会触发。改动插件的 PR，以及在 GitHub 的 Actions 里手动运行 Plugins，都会构建并打包全部插件，不上传。

已经打开的客户端最迟约 6 小时后更新，新启动的客户端约 30 秒后检查。打开「插件」页会立即检查。

| 命令 | 作用 |
| --- | --- |
| `npm run plugins:publish -- <编号>` | 在本机发布 `plugin.json` 中的版本，CI 用的也是它 |
| `npm run plugins:publish -- <编号> --once` | 这个版本已经发布过时什么都不做 |
| `npm run plugins:publish -- <编号> --app 0.1.11` | 指定最低客户端版本 |
| `npm run plugins:publish -- <编号> --dry-run` | 只检查和打包 |
| `npm run plugins:publish -- <编号> --withdraw 1.1.0` | 撤回一个版本 |

规则：

- 默认最低客户端版本是仓库当前的版本，因为插件只和它一起测过。0.1.10 和更早的正式版没有读取清单的代码，只使用安装包里的插件，不受清单影响。确认旧客户端也能用时，再用 `--app` 放宽。
- 有未提交的修改时拒绝发布。
- 版本发布后内容不能改。内容有变化就提高版本号。
- 中断后可以重新运行同一条命令，已上传的包会跳过。

CI 用 `release` 环境里的 `QINIU_ACCESS_KEY`、`QINIU_SECRET_KEY` 和 `BOHU_PLUGINS_PRIVATE_KEY`，这个环境要允许 `plugin-*-v*` 标签。在本机发布需要 `qshell` 的存储凭证，以及 `~/.config/bohu-release/plugins-private.pem`。这把密钥只签插件清单，与客户端更新的密钥分开。公钥在 `scripts/release/plugins-public.pem`，并写进客户端。密钥丢失后，已安装的客户端无法再收到插件更新，请备份。

## 其他仓库的插件

星汉多维表格和它的扩展、红娘工作台、IM 在自己的仓库里开发，有自己的密钥（IM 和红娘工作台共用一把）、版本和[清单](plugin-projects.md#打包上传和安装)，发新版本不经过这里。「插件」页上有哪些这样的插件，由一份名单决定：

- 来源是 [offered.ts](../src/main/plugins/offered.ts) 里的 `directory`。它随客户端带一份，线上也有一份 `https://oss.zqyd.setbug.com/bohu/plugins/offers.json`，用官方插件的密钥签名。客户端用 `serial` 大的那份，所以新增插件不用发客户端版本。0.1.14 和更早的版本只用自带的。
- 名单写着每个插件的公钥，所以能改名单的人就能决定客户端相信谁。地址不写在名单里，固定是 `bohu/plugins/<编号>/`。官方插件的编号在名单里会被忽略。
- 从名单里去掉的插件不再提供安装和更新，已经装上的继续能用。

新增或修改：

1. 先把插件发布到 `bohu/plugins/<编号>/`。
2. 改 `directory`，把 `serial` 加一，合并到 main。其他语言的名称和说明写在 `words` 里，已经发出去的客户端不认识新的翻译。
3. `npm run plugins:offers -- --dry-run` 检查每个插件都能用它的公钥读到清单，PR 里也会检查。
4. 给合并后的提交打标签 `plugin-offers-v<serial>` 并推送，CI 签名并上传。

## 撤回

撤回会从清单里删除这个版本。客户端下次检查后回到清单里的上一个版本，正在打开的页面关闭后才切换。

没有上一个版本时，这个插件会停止运行，直到有新版本，用户的数据不受影响。只有一个版本时，先发布修复过的更高版本，再撤回旧的。

## 客户端选哪个版本

在清单中从新到旧，选第一个同时满足以下条件的版本：

1. 最低客户端版本不高于当前客户端。
2. 权限不超过用户同意过的权限。
3. 已下载，文件摘要与清单一致。

安装时总是用最新的一个，先列出它的权限和会打开的文件。

| 情况 | 结果 |
| --- | --- |
| 插件页面正在打开 | 继续用旧版本，新版本先下载好，全部关闭后切换，或下次启动时在打开项目之前切换。使用它的其他插件的页面也算 |
| 新版本需要更多权限 | 不下载，在「插件」的详情里询问，同意后下载 |
| 更新下载中断或包损坏 | 保持现有版本，下次检查时重试 |
| 安装时网络中断 | 自动续传几次，仍不成功就说明原因，可以点「重试」 |
| 本地文件被改动 | 启动时发现，不运行，随即重新下载。没连上时每 5 分钟重试 |
| 用户停用了插件 | 更新后仍然停用 |
| 用户卸载了插件 | 删除下载的文件和同意过的权限，保留 `plugin-data/<编号>`，重新安装后继续使用 |
| 项目或个人插件编号相同 | 仍按项目、个人、官方的顺序优先 |

## 从自带插件的版本升级

0.1.10 和更早的版本把这四个插件放在安装包里。第一次启动新版本时，用过的插件在后台自动装回，不再询问，数据、设置和停用状态不变。新用户一个都没有。

「用过」看数据目录里留下的痕迹，满足一项即可：

- 有 `plugin-data/<编号>`。剪辑台、CSV 表格和网页一打开就会建立它。
- 在 `plugins.json`、`plugins-more.json` 或 `plugin-activity/` 里有这个插件的记录。
- 字幕不保存任何东西，看 `thumbs/` 里有没有插件画的缩略图。只在列表里用过字幕、没在画布上显示过的，需要自己再装一次。

判断只做一次，结果写在 `plugins-more.json` 的 `own` 里。这时没有网络也不会丢失：列表里会说明「连上网络后会自动装好」，客户端每 5 分钟重试，打开「插件」页时立即重试。

## 清单格式

地址是 `https://oss.zqyd.setbug.com/bohu/plugins/index.json`，插件包在同一目录的 `<编号>/<版本>.tgz`。

```json
{
  "kind": "bohu-plugins",
  "serial": 3,
  "plugins": {
    "cut": [
      {
        "version": "1.1.0",
        "app": "0.1.11",
        "size": 5490000,
        "sha256": "<插件包的 SHA-256>",
        "content": "<解压后文件的摘要>",
        "permissions": ["project:read"],
        "opens": ["*.cut/"]
      }
    ]
  },
  "signature": "<Ed25519 签名，Base64>"
}
```

| 字段 | 含义 |
| --- | --- |
| `serial` | 每次发布加一，客户端只接受更大的序号 |
| `plugins.<编号>` | 可用版本，从新到旧，最多保留 10 个 |
| `app` | 最低客户端版本 |
| `sha256`、`size` | 下载时校验 |
| `content` | 每次启动时校验 |
| `permissions` | 需要的权限，必须包含插件自己清单里的全部权限 |
| `opens` | 会打开的文件，安装前显示。以 `/` 结尾的是文件夹 |
| `signature` | 对去掉本字段后的 `JSON.stringify` 结果签名 |

客户端只提供 [src/main/plugins/offered.ts](../src/main/plugins/offered.ts) 里列出的官方插件，清单中的其他编号会被忽略。名称、说明和颜色也在那里，没有网络时也能显示，测试保证与 `plugins/` 一致。

## 保持兼容

- `src/plugins/table.ts` 把应用里的 CSV 识别和分镜规则打包进表格插件。分开发布后，应用和插件里的规则可能来自不同版本，修改时要让旧文件的识别结果保持不变。
- 插件使用新的接口时，最低客户端版本必须是第一个提供该接口的版本。
- 旧客户端不认识的权限或清单字段会让这个版本被跳过，不影响现有版本。

## 代码

| 文件 | 职责 |
| --- | --- |
| [src/main/plugins/catalog.ts](../src/main/plugins/catalog.ts) | 清单格式、签名、可用版本 |
| [src/main/plugins/offered.ts](../src/main/plugins/offered.ts) | 可以安装的官方插件和其他仓库的插件 |
| [src/main/plugins/directory.ts](../src/main/plugins/directory.ts) | 其他仓库插件名单的格式和签名 |
| [scripts/release/offers.mjs](../scripts/release/offers.mjs) | 发布这份名单 |
| [src/main/plugins/cloud.ts](../src/main/plugins/cloud.ts) | 检查、安装、更新和卸载，决定每个插件从哪个文件夹运行 |
| [src/main/plugins/arrivals.ts](../src/main/plugins/arrivals.ts) | 下载进度和速度，和其他仓库的插件共用 |
| [src/main/plugins/store.ts](../src/main/plugins/store.ts) | 装了哪些、同意过什么，以及升级时的判断 |
| [src/main/plugins/service.ts](../src/main/plugins/service.ts) | `settle` 在页面关闭后切换版本 |
| [src/main/runtime/download.ts](../src/main/runtime/download.ts) | 断点续传，和 Codex、FFmpeg 共用 |
| [scripts/release/plugins.mjs](../scripts/release/plugins.mjs) | 发布命令 |
| [scripts/release/pluginPackage.mjs](../scripts/release/pluginPackage.mjs) | 打包和修改清单 |

本地文件在 `用户数据/plugin-runtime/cloud/`：下载的版本和最近一份清单。可以随时删除，客户端会重新下载已安装的插件。

## 验证

```sh
node --experimental-transform-types --import ./tests/register.mjs --test tests/pluginCloud.test.mts tests/pluginArrivals.test.mts
npm run build
node_modules/.bin/electron scripts/test-plugin-cloud.cjs
node_modules/.bin/electron scripts/test-plugin-download.cjs
```

后两条在真实客户端里用临时密钥和本机服务器测试安装、升级、后台更新、隔离、权限确认、卸载和慢速网络下的进度，不访问线上。发布剪辑台、表格或其他插件前，再运行对应的 `scripts/test-cut.cjs`、`scripts/test-table.cjs`、`scripts/test-plugins.cjs`。
