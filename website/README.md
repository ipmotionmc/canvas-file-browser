# 素材画布官网与交互回放

在本仓库内维护的独立静态官网。React + Vite；复用 `src/core/replay/`，不连接 Electron 或 Agent 服务。

```sh
npm run website:dev
npm run website:build
npm run website:preview
```

开发地址 `http://127.0.0.1:8775/`。产物 `dist/website/` 可完整部署到任意静态服务器，也支持子路径部署。不要直接双击 HTML，资源包需要通过 HTTP(S) 读取。正式部署使用 HTTPS；localhost 开发可使用 HTTP，资源摘要校验依赖浏览器 Web Crypto。

- 三组可切换案例：宣传片创作、摄影选片、代码交付。
- 播放、暂停、拖动时间轴、章节跳转、全屏；镜头可自由探索。
- 阅读 Markdown / CSV / 源码，查看相对路径图片和历史版本，播放包内视频。
- “演示节奏”把录制时间映射到展示时间；不用一比一等待。对话按用户输入、Agent 回复的顺序逐字展示，时间不足时自动在对应位置增加阅读停留，总演示时长随之延长。导出的回放保留这些停留，重新导入不会重复叠加。
- “录制体验”记录网页沙盒中的示例流程、聊天、相机、打开文件、移动节点和新建笔记。
- 结束后可直接回放，导出含资源的 `.canvas-replay.json`；导入后校验哈希并恢复。
- `?embed=1` 是纯播放器布局。包可随静态站点部署，所有资源均在包内。

预设示例由 `scripts/build-replay-demo.mts` 使用正式 `OperationRecorder` 生成，`npm run website:fixtures` 可重建。两张图片为本次设计生成的示例素材，色彩视频为项目中已有的演示素材，不表示网页调用了模型生成。真实桌面录制器尚未接入，接入边界见 [Canvas OP v1](../docs/canvas-op-v1.md)。
