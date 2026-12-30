# 官方插件的发布和更新

官方插件（剪辑台 `cut`、CSV 表格 `table`、字幕 `subtitles`、网页 `webpage`）可以单独发布，不用发客户端版本。客户端把新版本下载到本地，再从本地运行。

插件能做什么、怎么写，见 [plugins.md](plugins.md)。

## 要点

- 插件从本地磁盘运行。网络只用来检查和下载新版本，断网时照常使用。
- 沙箱、权限和消息接口与来源无关。云端版本和安装包里的版本使用同一套隔离。
- 安装包里保留每个插件的一份，云端没有更新、下载失败或文件损坏时使用它。
- 只有用插件密钥签名的清单才有效，只运行摘要与清单一致的文件。
- 从源码运行（`npm run dev`）和浏览器版不检查云端，始终使用仓库里的插件。

## 发布一个插件

1. 修改 `plugins/<编号>`，提高 `plugin.json` 里的 `version`，合并到 main。
2. 检查并打包，不上传：

   ```sh
   npm run plugins:publish -- cut --dry-run
   ```

3. 在真实客户端里验证，见「验证」。
4. 发布：

   ```sh
   npm run plugins:publish -- cut
   ```

已经打开的客户端最迟约 6 小时后更新，新启动的客户端约 30 秒后检查。

| 命令 | 作用 |
| --- | --- |
| `npm run plugins:publish -- <编号>` | 发布 `plugin.json` 中的版本 |
| `npm run plugins:publish -- <编号> --app 0.1.11` | 指定最低客户端版本 |
| `npm run plugins:publish -- <编号> --dry-run` | 只检查和打包 |
| `npm run plugins:publish -- <编号> --withdraw 1.1.0` | 撤回一个版本 |

规则：

- 默认最低客户端版本是仓库当前的版本，因为插件只和它一起测过。确认旧客户端也能用时，再用 `--app` 放宽。
- 有未提交的修改时拒绝发布。
- 版本发布后内容不能改。内容有变化就提高版本号。
- 中断后可以重新运行同一条命令，已上传的包会跳过。

发布机需要 `qshell` 的存储凭证，以及 `~/.config/bohu-release/plugins-private.pem`。这把密钥只签插件清单，与客户端更新的密钥分开。公钥在 `scripts/release/plugins-public.pem`，并写进客户端。密钥丢失后，已安装的客户端无法再收到插件更新，请备份。

## 撤回

撤回会从清单里删除这个版本。客户端下次检查后回到清单里的上一个版本，没有上一个版本时用安装包里的那份。正在打开的页面关闭后才切换。

安装包自带的版本不能撤回，需要发布一个更高的版本来修复。

## 客户端选哪个版本

在清单中从新到旧，选第一个同时满足以下条件的版本：

1. 比安装包里的版本新。
2. 最低客户端版本不高于当前客户端。
3. 权限不超过安装包版本已有的权限和用户同意过的权限。
4. 已下载，文件摘要与清单一致。

没有符合的就用安装包里的版本。

| 情况 | 结果 |
| --- | --- |
| 插件页面正在打开 | 继续用旧版本，全部关闭后切换 |
| 新版本需要更多权限 | 不下载，在「插件」的详情里询问，同意后下载 |
| 下载中断或包损坏 | 保持现有版本，下次检查时重试 |
| 本地文件被改动 | 启动时发现，改用安装包里的版本，再重新下载 |
| 用户停用了插件 | 更新后仍然停用 |
| 项目或个人插件编号相同 | 仍按项目、个人、官方的顺序优先 |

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
        "permissions": ["project:read"]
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
| `permissions` | 需要的权限，必须与插件自己的清单一致 |
| `signature` | 对去掉本字段后的 `JSON.stringify` 结果签名 |

客户端目前只更新安装包里已有的插件，清单中的其他编号会被忽略。

## 保持兼容

- `src/plugins/table.ts` 把应用里的 CSV 识别和分镜规则打包进表格插件。分开发布后，应用和插件里的规则可能来自不同版本，修改时要让旧文件的识别结果保持不变。
- 插件使用新的接口时，最低客户端版本必须是第一个提供该接口的版本。
- 旧客户端不认识的权限或清单字段会让这个版本被跳过，不影响现有版本。

## 代码

| 文件 | 职责 |
| --- | --- |
| [src/main/plugins/catalog.ts](../src/main/plugins/catalog.ts) | 清单格式、签名、可用版本 |
| [src/main/plugins/cloud.ts](../src/main/plugins/cloud.ts) | 检查、下载、安装，决定每个插件从哪个文件夹运行 |
| [src/main/plugins/service.ts](../src/main/plugins/service.ts) | `settle` 在页面关闭后切换版本 |
| [src/main/runtime/download.ts](../src/main/runtime/download.ts) | 断点续传，和 Codex、FFmpeg 共用 |
| [scripts/release/plugins.mjs](../scripts/release/plugins.mjs) | 发布命令 |
| [scripts/release/pluginPackage.mjs](../scripts/release/pluginPackage.mjs) | 打包和修改清单 |

本地文件在 `用户数据/plugin-runtime/`：`builtin/` 是安装包里的插件，`cloud/` 是下载的版本和最近一份清单。可以随时删除 `cloud/`，客户端会重新下载。

## 验证

```sh
node --experimental-transform-types --import ./tests/register.mjs --test tests/pluginCloud.test.mts
npm run build
node_modules/.bin/electron scripts/test-plugin-cloud.cjs
```

最后一条在真实客户端里用临时密钥和本机服务器测试后台更新、打开中的页面、隔离和权限确认，不访问线上。发布剪辑台、表格或其他插件前，再运行对应的 `scripts/test-cut.cjs`、`scripts/test-table.cjs`、`scripts/test-plugins.cjs`。
