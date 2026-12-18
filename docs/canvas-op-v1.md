# Canvas OP v1：创作过程的记录与交互回放

状态：v1 已接入 Electron 的真实 AgentService、文件内容观察和 CanvasEngine。客户端与官网共用 FileCanvas / CanvasEngine；官网仅回放，不执行工具。

## 变更摘要和回放日志

会话的 `changes` 只对比本轮执行前后的文件快照，最多展示 300 项。下一轮会重置该列表。同一文件被多次改写时，摘要无法重建中间版本。

交互回放读取 `initial`、按序追加的 `operations` 和按内容指纹索引的 `resources`。一次 `fs.committed` 包含一组文件变化。消息增量、工具状态、画布视角和预览各自有事件类型，按同一时间轴排列。`ReplayTimeline` 在内存中创建检查点，定位时从最近检查点应用后续事件。回放不会调用模型、提交种子或修改工作目录。

- 桌面主进程在 `src/main/index.ts` 中连接会话订阅与采集服务。采集器可独立订阅、取消订阅，Agent 不需要调用回放接口。
- 渲染进程在应用层连接 `src/renderer/src/recording/controller.ts`。宿主实现负责读取目录、会话和画布上下文。会话面板和工作区顶栏共享状态与命令，界面卸载不会结束采集。正常退出应用时，主进程尝试将已采集事件保存到本地。
- 桌面端默认启用[项目创作历史](project-history.md)，并保留「录制创作」用于指定起点和目录。两种方式均可导出到独立播放器。文件和视角为采样观察，两次观察之间的变化可能合并。采集跳过隐藏项和 `*.seed.json`，分享前仍需检查对话、工具输出、提示词及打包的资源。

自动片段的 `initial` 包含序号 0 的项目目录树及文件版本。播放器从包内还原，缺少起始快照的旧自动记录按原始事件回放。可预览版本的 `resourceId` 必须对应资源表中的内容。仅保留文件信息的版本使用空 `resourceId` 和必填的 `unavailable` 对象，包含非负字节数 `size` 和原因 `size`、`format`、`budget` 或 `unreadable`。这种版本不提供下载，不能同时关联其他资源。

## 1. 产品定义

回放重建**用户看见的聊天和画布变化**。一条消息出现、文字追加、工具状态完成、文件生成、版本变化、目录移动、镜头移动、打开某个版本，都是可记录的事实。

播放器输入回放包，输出内存中的展示状态。它不持有 Agent、终端、Electron IPC 或本机文件写入接口；“工具完成”是一张可回放的状态卡片，不是重新执行工具的请求。

观众可以暂停、拖动时间轴、缩放画布、打开文件、切换已出现的历史版本。自由探索只改变当前观看状态；点击播放或跳转时恢复录制中的导览状态。新的 OP 只由客户端实际录制产生。官网观众的探索不改变原始记录。

## 2. 三个必须分开的概念

| 概念 | 含义 | 例子 | 所属模块 |
| --- | --- | --- | --- |
| Command | 一次尚待执行的意图，有审批、失败和冲突的可能 | 请 Agent 修改脚本、把文件移入目录 | 桌面端业务服务，网站没有执行器 |
| Domain OP | 已经确认发生的可观察状态变化 | 文件内容变为 v2、消息追加一段文字 | 录制日志与状态 reducer |
| Presentation OP | 用户看到的导航和排版变化 | 相机移动、选中、打开 v1 | 同一日志中的独立展示操作 |

例如用户点击“移动文件”：业务服务执行命令，执行成功并捕获文件结果后才产生 `fs.committed`。工具命令成功不自动等于文件捕获成功；两者各自提供可靠的事实。文件移动不能通过“删除旧路径 + 创建新路径”的界面动画代替，因为文件身份和历史版本应当延续。

OP 的名字使用“已发生”语义。`file.written` 描述一次已观察、已捕获的文件版本；不携带让播放器写磁盘的能力。`tool.updated` 只更新展示卡片。

## 3. 一个 OP 的身份与顺序

```json
{
  "id": "op-18",
  "sequence": 18,
  "at": 120100,
  "type": "fs.committed",
  "actor": { "kind": "agent", "id": "agent-demo" },
  "context": {
    "sessionId": "session-1",
    "turnId": "turn-1",
    "commandId": "optional-command-id",
    "causedBy": "op-17"
  },
  "data": {
    "transactionId": "first-delivery",
    "changes": [
      {
        "type": "file.written",
        "id": "script",
        "parentId": "deliveries",
        "name": "宣传脚本.md",
        "expectedVersionId": null,
        "versionId": "script-v1",
        "resourceId": "sha256:<64 位摘要>",
        "initialRect": { "x": 22, "y": 60, "width": 300, "height": 328 }
      }
    ]
  }
}
```

- `id`：同一录制中的唯一事件身份，不能复用。这里是简短 ID，不承诺跨录制全局唯一；跨录制引用使用 `recordingId + opId`。
- `sequence`：录制协调器分配的连续整数，从 1 开始，是唯一的重建顺序。时间相同也必须按此顺序应用。乱序、缺号与重复 ID 会被拒绝。
- `at`：自录制开始的单调时间，单位毫秒，可以相同，不可倒退。生产采集器使用主进程单调时钟，不用会被校时改变的系统墙钟排序。
- `actor`：`user / agent / system / external`。无法确认来源的文件变化使用 `external`，不能因为发生在 Agent 任务期间就归因给 Agent。
- `context`：会话、轮次、命令的关联信息。`causedBy` 指向本录制中已有的 OP；关联时间接近不构成因果证据。
- 录制器入口可以携带非发布字段 `sourceId`。同一来源事件重复到达、内容相同则只记一次；相同来源 ID 对应不同内容则报冲突。reducer 接受严格有序日志，不负责偷偷跳过错误。

相机缩放支持 10⁻⁶ 到 10⁶，避免把无限画布的浏览范围限制成普通页面的几倍缩放；录制坐标与设备像素比无关。

schema 版本放在回放包头 `format: canvas-replay, version: 1`。未知 OP 与未知主版本明确报错；不跳过可能改变状态的未知操作。未来新增可忽略的纯展示提示，需要明确声明兼容能力，不能靠“全部忽略未知事件”实现。

## 4. OP 字典

| OP | 关键数据 | 明确语义 |
| --- | --- | --- |
| `session.started` | session | 创建演示会话，初始状态为 idle；供应商名称是展示元数据 |
| `session.status.changed` | sessionId, status, activity | 会话在 idle / running / completed / failed 之间变化，同一会话可有后续轮次 |
| `message.created` | id, sessionId, role, text, references | 创建 user / assistant 消息；初始 revision 为 0 |
| `message.text.replaced` | id, expectedRevision, text | 流式消息的最终更正，替换文本并将 revision +1；不能更改已完成消息 |
| `message.text.appended` | id, expectedRevision, text | 向尚未完成的消息追加文字，成功后 revision +1 |
| `message.completed` | id, expectedRevision | 关闭消息流，revision +1；之后禁止继续追加 |
| `tool.updated` | tool.id, sessionId, title, detail, status, references | 新增或更新工具展示卡片；已完成/失败的调用不能退回 running，重试使用新 ID |
| `fs.committed` | transactionId, changes | 一次原子的文件状态事务，全部成功或全部拒绝 |
| `generation.updated` | jobId, kind, state, phase, outputPath, outputHash?, recipe? | 图片或视频生成进度。首次记录配方，后续更新保留配方，完成后按内容哈希定位结果 |
| `layout.changed` | changes: nodeId + rect | 只改空间布局，不改路径、父目录或内容版本 |
| `canvas.camera.changed` | x, y, zoom | 相机中心的世界坐标与相对起始展示框的缩放；不是屏幕像素 |
| `canvas.selection.changed` | nodeId 或 null | 改变选中项，不能指向不存在或已删除的节点 |
| `viewer.opened` | nodeId, versionId | 打开准确的文件版本；不能写成“打开这个路径的最新版” |
| `viewer.closed` | 空对象 | 关闭录制中的文件预览 |
| `chapter.marked` | title | 一个可导航的叙事节点，不改变文件内容 |

消息和工具的文件引用会在该 OP 时绑定当时的 versionId；可显式提供 referenceVersions 引用更早的已知版本。后来点击“第一版已交付”中的文件链接仍打开第一版，不悄悄指向最新版。目录引用只有 nodeId。

消息顺序和工具顺序根据首次创建的 sequence 展示，后续流式追加不把消息重新排到末尾。供应商原始事件先经过 adapter 归一化；UI 不解析 Codex / Claude 的私有日志。原型起始快照包含目录和文件，不含历史聊天；中途开始录制时，采集器把已有聊天投影成录制起点的消息 OP。

`canvas.layouts.changed` 保存以目录节点 ID 为键的原生 layout 文档。位置、尺寸、统一缩放、frame origin、层叠顺序和虚拟分组均保留；通过同一布局解析器校验。它不修改文件内容。

## 5. 文件系统语义

### 5.1 身份、位置、内容是三件事

`nodeId` 表示本次录制中的稳定实体身份。`parentId + name` 表示当前目录位置。`versionId` 表示某个文件内容的不可变版本。`resourceId` 表示实际字节的 SHA-256 摘要。相同内容可被多个版本引用，避免重复打包。

节点名只能是 basename，不接受绝对路径、斜杠、反斜杠、`.`、`..` 或控制字符。根目录是逻辑项目，不携带 `/Users/...` 之类本机路径。名称区分大小写，捕获端负责与实际文件系统的命名规则一致。

rect 的 x/y 相对于父目录左上角，标题栏所需留白由采集到的布局坐标表达；camera 使用展开后的世界坐标。逻辑根固定在原点，根的定位由 camera 表达，根 rect 只调整全局展示范围。视口适配始终以 initial 中的起始展示框为基准；根目录长大或布局改变不会偷偷改变镜头缩放。点击全局时再明确计算并记录新的 camera。

文件的内容更新不改变其位置和布局；目录移动不改变文件身份和已有版本。版本同时保存捕获时的项目相对路径，用于历史 CSV 附件解析。

### 5.2 fs.committed 内的变化

| change.type | 数据与前置条件 | 结果 |
| --- | --- | --- |
| `directory.created` | 新 id、已存在的父目录、唯一名称、初始 rect | 创建目录节点 |
| `file.written`，新文件 | expectedVersionId = null、新 versionId、已捕获 resourceId、initialRect | 创建文件及首个内容版本 |
| `file.written`，已有文件 | expectedVersionId 精确等于当前末版本，父目录与名称仍匹配；不接受 initialRect | 追加不可变版本，保留布局 |
| `node.moved` | 当前 expectedParentId / expectedName 匹配；新父目录存在，无同名冲突 | 同一身份移动或重命名；禁止根目录和目录循环 |
| `node.removed` | 活节点，不能是根目录 | 自身与后代成为 tombstone；历史版本和字节继续保留 |

事务内部按 changes 顺序验证，因此可以先建目录，再把文件移入它。外界只看到整个提交后的状态；不显示半个事务。任一变化不满足前置条件，输入状态保持原样。相同节点身份在删除后不能复用；恢复应作为未来明确的恢复操作或创建新身份，不能暗中取消删除标记。

删除选中节点会清空选择；删除正在打开的文件会关闭导览预览。观众仍可回到删除前的时间点打开历史文件。

### 5.3 外部写入与归因

桌面端现有 DirectoryWatcher 提供的是“目录脏了”，不是可直接回放的文件动作。捕获器应重新读取目标目录与文件内容，形成已确认的变化。

- 应用自己执行的移动有明确 nodeId 和命令结果，可记录 `node.moved`。
- 对外部重命名，只有可靠身份关联时才能保留身份。无法确认时，记录旧节点删除与新节点创建，并标为 external。
- 监听合并期间的多次覆盖可能只捕获到最后一个稳定版本。产品不能宣称采集到了每次临时写入。
- 文件读取前后核对 stat 与摘要；读取时又发生变化则重试或继续等待稳定。不能把修改后的字节配给修改前的事件时间。
- tool 状态与文件结果通过 commandId / turnId 关联，事实仍由各自采集点确认。现有“本轮目录变化”是核对摘要，不足以替代逐版本捕获器。

## 6. 两条时间线

录制顺序是事实；演示节奏是可编辑的叙事。

```json
{
  "sourceDuration": 192000,
  "presentation": {
    "segments": [
      { "id": "idea", "from": 0, "to": 10000, "duration": 5500, "label": "提出想法", "kind": "action" },
      { "id": "wait", "from": 10000, "to": 120000, "duration": 1200, "label": "压缩生成等待", "kind": "wait" },
      { "id": "delivery", "from": 120000, "to": 192000, "duration": 27000, "label": "查看交付", "kind": "action" },
      { "id": "hold", "from": 192000, "to": 192000, "duration": 2500, "label": "成果停留", "kind": "hold" }
    ]
  }
}
```

presentation 还可以用可选的 `featuredNodeIds` 指定官网推荐打开的交付物；它只组织展示，不改变 OP 或文件状态。

`from / to` 是录制时间，`duration` 是这一段在网页中占用的时间。片段必须连续覆盖全部录制时间，没有重叠或空缺。

- action：普通展示，可以适度压缩或放慢。
- wait：明确标识的等待，通常压到 1–2 秒；界面显示“等待已加速”。
- hold：source 时间不前进，只延长观众阅读停留。
- duration = 0：切掉一段展示等待；经过这段时间的全部 OP 仍按顺序归约，文件结果不会被漏掉。

播放时先把演示时间映射回 source 时间，再恢复对应的 sequence 前缀。不能直接按压缩后的时间过滤原始日志。边界时应用所有 `at <= sourceTime` 的 OP，同一时间按 sequence。一个 source 点可能对应一段 hold；source → presentation 导航选择它首次到达的位置。

工具的真实起止仍在 source 日志中，快进不会让工具再次执行，也不会把“完成”伪装成尚未捕获的结果。客户端导出时生成一版推荐节奏：长停顿默认压缩，打开文件后的阅读保留最多 6 秒，结尾停留 2 秒；可以继续在节奏编辑器中调整。原生画布约每 400ms 采样，仅记录变化；结束时排空队列并记录最终位置。

网页全局 1.5× / 2× 是额外观看速度；与片段编排独立。

## 7. 资源与历史查看

回放包包含起始快照、OP 日志、演示片段和内容寻址资源表：

```text
canvas-replay v1
├── initial                 录制开始时的逻辑目录与文件版本
├── operations[]            单调、有序、可验证的状态变化
├── resources[sha256:...]    MIME、字节长度、UTF-8、Base64 或独立媒体标识
└── presentation.segments[] source ↔ presentation 时间映射
```

小回放使用单个 `.canvas-replay.json`。较大媒体采用 `encoding: "external"` 和空的 `data` 字段。文件名由 SHA-256 和允许的 MIME 类型推导为 `replay-media/<sha256>.<ext>`。清单不能指定本机路径或外部 URL。独立清单默认拒绝外置资源，目录导入、本机历史和官网案例显式开启解析。

- 文本用只读 DOM 渲染；Markdown 使用受限文本排版；HTML、CSS、JS 作为源码查看，不执行。
- 浏览器导入使用 Blob URL，切换包和卸载时释放。官网使用同源媒体，桌面历史使用独立会话和只读协议，支持 Range。
- CSV 继续使用原有字段语义。相对路径从**该 CSV 版本捕获时的路径**出发，在**该版本 sequence 的目录快照**里解析；不能借用当前目录中的同名文件。
- 旧版本查看始终绑定 versionId。文件后来移动、覆盖或删除，不改变以前的字节。
- 目录导入、继续录制、导出和官网构建校验 SHA-256 和长度。本机历史在采集时计算摘要，回放时按大小检查副本，无需每次打开都读取全部视频。
- 导出包含起始文件及全部已记录历史版本引用的资源，也保留后来删除的版本；未被引用的资源不会打入最终包。

每段最多 50,000 OP、10,000 起始节点、500 资源。单项内嵌数据上限 12 MiB，总计 64 MiB，导入 JSON 上限 96 MiB。独立媒体单项上限 2 GiB，每段总计 4 GiB。未收录的文件版本使用显式缺失原因，不可引用不存在的资源。

## 8. 记录、整理、发布

1. 开始记录：选择项目范围、消息范围与允许捕获的素材；固定逻辑根目录。建立起始文件快照。
2. 采集：消息与工具通过 provider-independent adapter；文件字节捕获后提交 Domain OP；相机、布局、查看动作由 renderer adapter 采集。主进程录制协调器统一分配 sequence 与单调时间。
3. 停止：停止接受新采集，等待已入队的文件读取与资源写入完成，写结束标记，再生成一致的包。
4. 整理：选择章节，压缩等待，延长阅读，检查每个将公开的消息、文件版本和资源。删改消息属于生成一份公开投影，需要重新生成日志和快照，不能随意剪掉改变文件状态的 OP。
5. 导出：重写为项目相对路径、过滤录制器内部字段、校验资源、验证从起点到终点可重建。只导出明确选择公开的内容。
6. 发布：把播放器和回放包放进官网静态部署。这个原型只生成本地产物，没有自动上传或发布。

公开投影与本地原始录制分开：工具展示文案可以保留“生成分镜表”，终端输出、认证信息、本机绝对路径与无关目录默认不进入公开包。选择公开哪些原始文件内容，必须在导出前可审阅。

## 9. 播放器状态与观众状态

播放器维护两类状态：

- 记录状态：由 initial + OP 唯一恢复。
- 观看覆盖：观众暂停后临时选择的镜头、文件版本、展开项。它不修改源 OP。

打开文件或拖动画布会暂停导览。继续播放 / 跳转会清除观看覆盖，恢复当时的导览状态。仅客户端录制模式会把实际操作追加进新的日志。

检查点是播放器派生缓存，每 20 个 OP 或章节标记保存一次内存状态。任意跳转都复制最近检查点，再应用到目标前缀。不会倒放删除动作，也不会调用文件操作来撤销现实世界。先跳后跳、重复跳转，必须与从起点顺序归约到同一位置得到相同状态。

## 10. 代码边界

```text
src/core/operations.ts           稳定公共入口，导出以下独立模块
src/core/replay/types.ts         协议与状态类型
src/core/replay/validation.ts    无 IO 的基础校验
src/core/replay/state.ts         目录身份、路径与起始状态
src/core/replay/reducer.ts       原子状态归约，前置条件与事务校验
src/core/replay/timing.ts        双时间线及片段校验
src/core/replay/bundle.ts        包格式、资源字节与摘要校验
src/core/replay/recorder.ts      单调序号、来源去重、日志与导出
src/core/replay/timeline.ts      检查点、任意位置状态恢复
website/src/resources.ts         Blob 生命周期、文本和相对路径附件解析
website/src/player/useReplayController.ts  播放/暂停/跳转、导入导出
website/src/player/Canvas.tsx    目录画布，只消费状态与发出展示动作
website/src/player/Chat.tsx      消息与工具卡片
website/src/player/FileViewer.tsx 只读文本、CSV、图片、音视频与版本切换
website/src/player/Pacing.tsx    演示节奏编辑
website/src/player/ReplayExperience.tsx  组合页面与播放器控制
website/src/cases.ts             案例目录，播放器不包含具体业务剧情
scripts/build-replay-demo.mts    使用同一录制器生成三个案例包
```

core 不导入 React、Electron、供应商 SDK、DOM 或网络请求。网站只从包读取数据；接入新的 Agent 不需要修改播放器。未来附件渲染器可按 MIME 扩展，OP 与目录状态不依赖具体媒体组件。

## 11. 已接入的客户端边界

- `src/main/recording/service.ts`：选定项目目录内容观察、稳定节点身份、不可变内容版本、Agent 消息投影、录制结束导出。
- `src/main/recording/ipc.ts`：可信主窗口 IPC；开始录制时约束到当前画布目录或子目录。
- `src/renderer/src/recording/RecordingControls.tsx` 提供项目创作历史及手动录制入口。
- `src/renderer/src/components/FileCanvas.tsx`：客户端和官网共同拥有的引擎生命周期组件。
- `src/renderer/src/sources/replaySource.ts`：历史文件源，支持目录、缩略图、原文、原生布局、CSV 字段与包内相对路径图片。没有写盘接口。
- `CanvasEngine.captureScene()`：输出真实加载的目录布局、相机、选择项；虚拟分组通过原生 layout 文档保留，不创建假目录。

手动录制每 600ms 检查项目文件，消息更新也会触发检查。它保存实际观察到的版本，不承诺捕获两个采样之间的每一次磁盘写入。正在变化的大文件等待稳定后收录；项目最多 2000 项，媒体适用上面的独立资源限额；隐藏文件、依赖与构建目录、符号链接跳过，其他不支持资源有显式提示。工具详情最多保留 10000 字符，仅作展示。桌面端结束录制后保存在启动录制时所属项目的 `.canvas/changesets/` 目录，可另存为单个 JSON 或带素材的文件夹。当前不提供进程崩溃后的自动续录。

Agent 图片输入走供应商的多模态协议：Codex 使用 `localImage`，Claude 使用 image 内容块。图片通过用户选择器引用；项目外图片复制到项目 attachments 目录，原图不改动。

## 12. Demo 与验证

三个案例：宣传片创作（脚本/分镜两次版本）、摄影选片（照片移动与历史相对路径）、代码交付（HTML/CSS 源码及样式定向修改）。这三个案例明确标注为预设剧情；新增的 Remotion 案例单独使用本机真实录制包，不能将预设改名冒充真实。

```sh
npm run website:dev        # http://127.0.0.1:8775/
npm run website:build      # dist/website，可独立静态部署
npm run website:preview    # 预览构建结果
npm run typecheck
npm test
```

`?embed=1&case=photo-demo-1` 是指定案例的纯播放器入口。自录或导入的包导出后与播放器同目录部署，通过 `?embed=1&replay=文件名.canvas-replay.json` 加载；只接受本目录的包文件名。父页面控制消息限定 `channel: canvas-replay/v1`，只接受同源父窗口的 play / pause / seek，能力只限观看状态。嵌入其他域名也可正常观看，跨域父页面不能控制它；需要受控跨域控制时再增加显式允许的父 origin。

自动测试覆盖：双时间轴压缩与停留、来源事件去重、事务原子失败、写入前置版本、文件移动/删除历史、消息增量顺序、路径与循环校验、未知 OP、资源摘要，以及三个实际案例的乱序 seek 与顺序归约一致性。
