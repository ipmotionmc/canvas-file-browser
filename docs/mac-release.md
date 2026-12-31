# 唐伯虎 Mac 内测发布

## 首次使用

当前包面向 Apple 芯片 Mac。打开 DMG，将唐伯虎拖到「应用程序」后从本机启动。内测采用 ad hoc 签名，尚未做 Developer ID 签名与公证。系统可能阻止首次启动，参见 [Apple 的说明](https://support.apple.com/zh-cn/102445)。

首次启动可选语言、主题和本地项目文件夹。Codex CLI 检测会查找本机命令以及 Codex 应用内的可执行文件。没有 CLI 时可打开[安装指南](https://developers.openai.com/codex/cli/)，完成安装后点击重新检测。登录使用 [Codex App Server](https://developers.openai.com/codex/app-server/) 的浏览器登录流程。凭据归 CLI 管理。

「验证并进入」会在独立临时目录发出一次简短的只读测试请求，可能消耗少量额度。测试线程不写入项目历史。使用内置 ChatGPT 服务时，验证和验证后新建的对话可使用 HTTPS 兼容配置。自定义服务沿用原有提供商。也可以先浏览文件，再从「设置 → Agent」测试连接。

已有项目沿用原用户目录和偏好设置。在欢迎页或「设置 → 生成服务」选择 PPIO 或 Novita，填写自己的 API Key。两个服务可以共用一个提供商，也可以分别选择。视频使用参考素材时还需填写 R2 存储配置。表单只检查格式，不会自动发起付费任务。配置加密保存在本机，移除后原有的 [.env](../.env.example) 配置继续生效。剪辑需要本机可用的 FFmpeg 和 FFprobe。

## 制包与发布

在安装 Xcode 命令行工具的 Apple 芯片 Mac 上使用 Node 22.19 或更高版本、npm 和已登录的 qshell。正式发布前检查版本号、目标渠道和签名公钥。命令会发布到公开下载地址。

```sh
npm ci
npm version patch --no-git-tag-version --ignore-scripts
# 写好 docs/releases/<新版本号>.md：几行用户能看懂的更新内容，并在 docs/releases/index.json 加上版本号和发布日期
npm run typecheck
npm test
npm run mac:build
```

每个版本都要在 `docs/releases/<version>.md` 写更新内容，并在 `docs/releases/index.json` 记下版本号和发布日期（参照星汉编辑器的 changelog），缺少任何一项，标签构建和本地正式制包都会失败。`mac:publish` 之后会自动运行 `changelog:publish`，把所有说明和索引上传到 `oss…/bohu/changelog/`；只改了说明时也可以单独运行它。每行一条，用户的说法，`#` 开头的标题行不显示。内容随签名清单发布（不超过 4000 字），也写进官网的 release JSON，并打包进应用：

- 发现新版本时，应用弹窗列出更新内容，增量包可以立即重启或下次打开时生效，完整包打开下载。每个版本只主动弹一次，菜单「检查更新…」随时再打开。
- 新版本第一次启动时弹一次「已更新到 x.y.z」，列出上次用过的版本之后的每一版。全新安装不弹。
- 发现新版本时，客户端从 OSS 的 changelog 读出中间跳过的每一版一起显示，目标版本用签名清单里的说明；读不到时只显示目标版本，不影响更新。
- 「设置 → 软件更新」的更新日志列出全部版本和日期，内容打包在应用里，开发版也能看。
- 官网下载页显示每个平台的更新日期和完整更新日志。日期和最新说明来自 release JSON（`sync-site` 写入），历史版本随官网构建。
- 下载时，侧栏底部显示版本、百分比和网速，点开可看大小、剩余时间和更新内容，「设置 → 软件更新」里也有。下载好以后，侧栏保留「更新到 x.y.z」。
- Windows 版没有增量更新。它读取官网签名的 `windows-release.json`，在后台下载并校验完整安装包。点「立即重启更新」后，安装程序显示自己的进度窗口，装好自动重新打开；只是退出应用时仍静默安装。为所有用户安装的版本需要系统授权，更新时也保持静默。是否显示进度由新安装包决定（`scripts/release/installer.nsh`），所以旧版客户端升级时同样能看到。

## 自动发布

推送 `v*` 标签后，CI 依次构建并校验两个平台的安装包、签名 Mac 增量清单，然后由 `publish` 任务自动发布：`mac:publish`（含 `mac:sync-site` 和 `changelog:publish`）、`win:publish`（签名 `windows-release.json`）。CI 不改仓库，也不开 PR。上传是否成功以七牛返回的内容哈希为准。用户从 CDN 下载安装包，官网服务器另存一份，给连不上 CDN 的 Windows 客户端备用。这一份由服务器自己从 CDN 下载并核对校验值，下载不成时才由 CI 传过去。CI 在海外，不一定连得上国内 CDN：连不上时只在运行记录里给出警告，不中断发布；连得上而内容不对时才失败。失败后面的步骤不会执行，可以重跑失败的任务，或在本机用同样的命令补发。

发布成功后，发版本的人再开一个 PR，把官网的下载信息记进仓库。安装包的大小和校验值构建后才有，所以不能放进改版本号的 PR：

```sh
for p in mac windows; do curl -fsS "https://www.shinghan.com/canvas/$p-release.json" -o website/$p-release.json; done
```

官网页面打开时读取线上的同名文件，仓库里的只是读不到时的备用值，所以这个 PR 晚一点合并不影响下载。

`publish` 运行在 `release` 环境，需要：

- Secrets：`BOHU_UPDATE_PRIVATE_KEY`（发布私钥）、`QINIU_ACCESS_KEY`、`QINIU_SECRET_KEY`（七牛上传和刷新 CDN）、`DEPLOY_SSH_KEY`（只用于发布的 SSH 私钥）。
- Variables：`DEPLOY_HOST`、`DEPLOY_PORT`、`DEPLOY_USER`、`DEPLOY_KNOWN_HOSTS`（服务器的 `ssh-keyscan` 结果）。

本机发布仍然可用，SSH 参数来自星汉的部署环境（`scripts/release/remote.sh`）。

## 本机发布

在 `dist/releases/<version>` 中检查 DMG 和 EE 增量包。用独立的用户数据目录验证首次使用和已有项目恢复。通过后执行 `npm run mac:publish`。版本号必须递增。不要并行发布同一渠道。制包脚本拒绝覆盖已有版本目录，发布脚本会校验同名的远端产物。

- 七牛使用本机 qshell 配置，前缀为 `bohu/beta/macos-arm64/`。先上传 DMG 和 EE ZIP，用七牛的内容哈希确认，再看一眼 CDN 上的副本，最后发布签名清单，刷新清单缓存。
- EE 的 `ee-bin updater` 生成只含 app.asar 的增量包。该包更新应用代码和资源，不含 Electron。启动器、原生依赖或签名策略变化时，应递增 `src/main/updates/protocol.ts` 中的运行时兼容标识并发完整包。
- 发布私钥为 `~/.config/bohu-release/update-private.pem`，仅限发布者读取。须在受控渠道加密备份。公钥为 `scripts/release/update-public.pem`。现有渠道不可重新初始化密钥。用户端不含上传凭据和签名私钥。
- 正式安装包启动后约 5 秒检查一次，此后每 30 分钟检查。菜单和设置支持手动检查。开发启动器不参与自动更新。下载后校验签名和两层摘要，重启时从用户目录加载。若首次加载在界面就绪前中断，下次启动恢复上个可用版本。
- 需要撤回已启动成功的版本时，用上个可用代码制成更高版本发布。更新器拒绝降级。Finder 显示的是原安装包的版本，生效版本以「设置 → 软件更新」为准。

## 官网下载

[固定下载页](https://www.shinghan.com/canvas/?download=mac) 打开后会读取同源的 mac-release.json。发布成功后 npm 自动运行 mac:sync-site，从线上清单验签并提取版本与包大小，原子更新该文件，同时更新官网构建的本地备用值。需要现有的星汉 SSH 部署环境，默认读取 ~/dev/xinghan-editor，也可指定 XINGHAN_ROOT。若只有同步步骤失败，执行 npm run mac:sync-site 即可，无需重新上传安装包。
