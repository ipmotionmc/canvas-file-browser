# 运行时工具（一键安装 Codex 和 FFmpeg）

本机没有 Codex CLI 的用户，可以在欢迎页或「设置 → Agent」点「一键安装」，把官方 Codex 装进唐伯虎自己的目录，不改系统 PATH，也不需要管理员权限。登录唐伯虎账号后，Codex 走账号的网关和额度，不需要 OpenAI 账号。

- 安装位置：macOS 在用户数据目录下的 `runtime/`，Windows 在 `%LOCALAPPDATA%\Bohu\runtime\`（不随漫游账号同步，路径不含中文）。每个工具只保留当前版本。
- 检测顺序：用户自己装的 Codex（PATH、nvm、Codex/ChatGPT 桌面应用）优先，都不可用时才用唐伯虎装的这份。
- 下载：从我们的 CDN（`https://oss.zqyd.setbug.com/bohu/runtime/`）下载 OpenAI 原样的 npm 平台包，边下边算 SHA-256，断线自动续传。大小和摘要写死在 `src/main/runtime/catalog.ts`，就是 GitHub release 公布的 digest，下载内容对不上就不安装。安装最后会启动一次 `codex --version`，启动不了的不保留。
- 解压只接受普通文件和目录，拒绝链接、绝对路径和 `..`。

## 升级工具（和客户端版本无关）

用哪个版本的 Codex、FFmpeg 由一份签名清单决定：`src/main/runtime/catalog.ts` 里的 `builtin`（带 `serial` 序号）随客户端打包，同样内容用发布密钥签名后放在 `oss…/bohu/runtime/manifest.json`。客户端启动 30 秒后和之后每 6 小时读一次 CDN 上的清单，验签通过且序号更高就采用并缓存在本地（离线时用缓存或内置的）。

- 只升级这台电脑装过的工具；新版本在后台下载、校验、试启动，装好之前一直用旧版本，装好后删掉旧版本。用户「用本机的还是唐伯虎的」的选择不变。升级失败只写日志，旧版本照常用。
- 「设置」里显示已装版本；有新版本时显示「新版本 x 会在后台自动更新」或「正在更新到 x · N%」，旁边的 ↻ 可以立即检查。

升级 Codex 的步骤：

```sh
gh release download rust-v<版本> --repo openai/codex -p 'codex-npm-darwin-arm64-<版本>.tgz' -p 'codex-npm-win32-x64-<版本>.tgz' -D /tmp/codex
shasum -a 256 /tmp/codex/*.tgz   # 与 GitHub release 页面的 digest 对照
```

在 `catalog.ts` 改版本、文件名、大小和摘要，并把 `serial` 加一，然后：

```sh
npm run runtime:publish -- /tmp/codex codex
```

脚本先上传还不存在的包并从 CDN 读回校验，再确认清单里所有包都在 CDN 上，最后用 `~/.config/bohu-release/update-private.pem` 签名、上传清单并读回比对。序号只能往前，CDN 上已有更高序号或同序号不同内容时会拒绝。只改清单时用 `npm run runtime:publish -- --manifest`。所有装了客户端的用户会自动升级，不需要发客户端版本；下次发客户端时内置清单也是新的。新版本要先用本机的协议测试（会话、审批、起标题）确认兼容。

## FFmpeg

「设置 → 视频工具」可一键安装 FFmpeg 9.1。本机已有 FFmpeg 的用户也可以「下载并使用」，随时改回本机的。剪辑合成、视频插件（`BOHU_FFMPEG`）、Agent 的媒体工具都通过 `binary()` 取用；Agent 自己写的 ffmpeg 命令通过 PATH 找到它（选用时排在最前，否则排在本机的之后）。

- 用的是 GPL 版本（含 libx264、libx265、libass、freetype），因为合成和 Agent 写的命令都默认用 libx264。macOS 来自 martin-riedl.de（带开发者签名），Windows 来自 GitHub 上的 BtbN/FFmpeg-Builds。
- `scripts/release/ffmpeg-package.mjs` 先按上游公布的 sha256 校验，再只保留 ffmpeg、ffprobe，并附上 GPLv3 全文（LICENSE.txt）和上游地址、摘要、构建脚本、源码提供说明（SOURCE.txt），重新打成 tgz。catalog 固定的是重新打包后的摘要。
- 上传：`npm run runtime:publish -- <tgz 目录> ffmpeg`。
- macOS 上苹方（PingFang）是系统保留字体，任何外部程序（包括 FFmpeg 的 libass）都打不开，字幕会显示成方块。用 ASS 字幕或 drawtext 烧中文字幕时请写 Hiragino Sans GB、STHeiti 等系统可读的字体。
