# 运行时工具（一键安装 Codex 和 FFmpeg）

本机没有 Codex CLI 的用户，可以在欢迎页或「设置 → Agent」点「一键安装」，把官方 Codex 装进唐伯虎自己的目录，不改系统 PATH，也不需要管理员权限。登录唐伯虎账号后，Codex 走账号的网关和额度，不需要 OpenAI 账号。

- 安装位置：macOS 在用户数据目录下的 `runtime/`，Windows 在 `%LOCALAPPDATA%\Bohu\runtime\`（不随漫游账号同步，路径不含中文）。每个工具只保留当前版本。
- 检测顺序：用户自己装的 Codex（PATH、nvm、Codex/ChatGPT 桌面应用）优先，都不可用时才用唐伯虎装的这份。
- 下载：从我们的 CDN（`https://oss.zqyd.setbug.com/bohu/runtime/`）下载 OpenAI 原样的 npm 平台包，边下边算 SHA-256，断线自动续传。大小和摘要写死在 `src/main/runtime/catalog.ts`，就是 GitHub release 公布的 digest，下载内容对不上就不安装。安装最后会启动一次 `codex --version`，启动不了的不保留。
- 解压只接受普通文件和目录，拒绝链接、绝对路径和 `..`。

## 升级 Codex 版本

```sh
gh release download rust-v<版本> --repo openai/codex -p 'codex-npm-darwin-arm64-<版本>.tgz' -p 'codex-npm-win32-x64-<版本>.tgz' -D /tmp/codex
shasum -a 256 /tmp/codex/*.tgz   # 与 GitHub release 页面的 digest 对照
```

把版本、文件名、大小和摘要写进 `src/main/runtime/catalog.ts`，然后上传：

```sh
npm run runtime:publish -- /tmp/codex
```

脚本只上传还不存在的文件，从不覆盖；每个文件上传后都从 CDN 下载回来再校验一次。随新版客户端发布后，用户点「一键安装」装的就是新版本。新版本要先用本机的协议测试（会话、审批、起标题）确认兼容。

## FFmpeg

「设置 → 视频工具」可一键安装 FFmpeg 9.1。本机已有 FFmpeg 的用户也可以「下载并使用」，随时改回本机的。剪辑合成、视频插件（`BOHU_FFMPEG`）、Agent 的媒体工具都通过 `binary()` 取用；Agent 自己写的 ffmpeg 命令通过 PATH 找到它（选用时排在最前，否则排在本机的之后）。

- 用的是 GPL 版本（含 libx264、libx265、libass、freetype），因为合成和 Agent 写的命令都默认用 libx264。macOS 来自 martin-riedl.de（带开发者签名），Windows 来自 GitHub 上的 BtbN/FFmpeg-Builds。
- `scripts/release/ffmpeg-package.mjs` 先按上游公布的 sha256 校验，再只保留 ffmpeg、ffprobe，并附上 GPLv3 全文（LICENSE.txt）和上游地址、摘要、构建脚本、源码提供说明（SOURCE.txt），重新打成 tgz。catalog 固定的是重新打包后的摘要。
- 上传：`npm run runtime:publish -- <tgz 目录> ffmpeg`。
- macOS 上苹方（PingFang）是系统保留字体，任何外部程序（包括 FFmpeg 的 libass）都打不开，字幕会显示成方块。用 ASS 字幕或 drawtext 烧中文字幕时请写 Hiragino Sans GB、STHeiti 等系统可读的字体。
