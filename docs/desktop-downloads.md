# 桌面端构建和官网下载

下载页位于 [唐伯虎下载](https://www.shinghan.com/canvas/download/)。主页的 `?download=mac` 链接继续有效。移动端可复制下载页地址。

## GitHub Actions

指向 main 的 PR 和 main 上的提交只跑一个检查任务（macOS）：类型检查、全部测试、下载统计脚本的测试和官网构建，不打安装包。v 开头的版本标签（或手动运行）才构建 Windows x64 与 macOS ARM64：Windows 静默安装后检查欢迎页，Mac 验证 DMG，并用临时密钥检查签名与篡改拒绝逻辑。安装包和 SHA256SUMS 保存 14 天。

仅当标签等于 package.json 中版本号加前缀 v 且两端都通过时，独立的 Linux 任务才使用 release 环境中的 BOHU_UPDATE_PRIVATE_KEY。该环境只允许 v* 标签。签名任务验证 DMG、增量压缩包和内部 app.asar，再生成 Bohu-signed-update。普通构建中的 unsigned.json 不能发布。此签名只用于 Mac 增量更新。安装程序未做 Apple 公证或 Windows Authenticode 签名。

## 发布

1. 每次更换二进制都递增版本，包括重新构建。审核对应提交后推送版本标签。用 `gh run download RUN_ID -D dist/ci` 下载该次成功的产物，在两个平台目录中分别校验 SHA256SUMS。
2. Mac 将 Bohu-macos-arm64 里的 DMG、ZIP 和 Bohu-signed-update 里的签名 JSON 放进本机 dist/releases/版本号/，运行 `npm run mac:publish`。脚本验证签名和文件，先发布 OSS 更新，再同步官网。如仅官网同步失败，执行 `npm run mac:sync-site`。
3. Windows 执行 `npm run win:publish -- dist/ci/Bohu-windows-x64/Bohu-win-版本号-x64.exe`。必须提供同目录 CI 校验文件。Windows 暂时通过下载新版安装包更新。
4. 检查两个下载地址。再开一个 PR 更新 website 下两个 release.json（命令见 [mac-release.md](mac-release.md) 的「自动发布」）。安装包在服务器 /srv/canvas-replay/packages 保留，部署新版静态站时将已发布包硬链接到同一文件系统的站点 files 目录。下载元数据只能指向已验证的版本，禁止覆盖同版本包。官网 SSH 和 OSS 的凭证仅由发布机持有。

## 更新下载页

线上站点 `/srv/canvas-replay/current` 指向 `releases/<时间>/`，里面的展示回放不是本仓库 `vite build` 的产物，不能整站覆盖。只改下载页（或其他单个页面）时：

```sh
npx vite build --config vite.website.config.ts
npm run site:page -- download --dry-run   # 先看要上传的文件
npm run site:page -- download
```

脚本通过星汉编辑器的 `_common.sh` 连接服务器，把当前版本硬链接复制成新的 `releases/<时间>/`，只替换该页面的 index.html，补上它引用的带哈希资源，再切换 `current`，旧版本写进 `.previous-release`。线上的 release JSON 和 files/ 安装包随硬链接保留。脚本最后从公网核对页面和每个资源。要回退，把 `current` 指回 `.previous-release` 里的目录。

## 下载统计

运行 `npm run downloads:stats` 通过现有的星汉 SSH 配置查询。服务端将 scripts/release/download-stats.py 放在 /srv/canvas-replay/admin 下，每分钟在这个目录运行 `python3 download-stats.py --quiet`。命令行查询也会立即读取新增记录。聚合结果和读取位置保存在站点外的 counts.json。新增统计不保存用户标识、IP 或原始日志。

按服务器本地日期、平台、版本分别汇总。点击是下载按钮发出的可选请求，可能被拦截。完整表示返回 200 且正文长度等于安装包大小，包含直接访问安装包的请求。分段统计 206 请求数，不能合并推算下载人数。中断和失败单列。没有统计客户端安装、独立用户、旧 OSS 直链或自动更新；安装和使用情况见 [usage-statistics.md](usage-statistics.md)，下载次数在额度中心的「使用统计」里也能看到。日志轮转或采集进程停机可能丢失未读取的日志尾部。运维校验可在文件 URL 上加 `?verify=1` 排除请求。
