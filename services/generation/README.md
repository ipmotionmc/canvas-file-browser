# 生成服务

Go 编写的独立后端，统一保管 Nano Banana 2、GPT Image 2（生图）、Seedance 2.0 / 2.5 / 2.6、PixVerse V7（生视频）和 Seed Audio 1.5（音乐、音效、配音）以及 Paraformer（语音转文字）的供应商密钥与 R2 配置。客户端、本机浏览器版和 Web 工作台的后端用访问令牌调用它，不接触真实密钥。任务记录、去重、恢复和文件保存仍由调用方负责，本服务不保存生成结果。

## 部署

```sh
cp config.example.yaml config.yaml   # 填写令牌、供应商密钥和 R2
docker compose up -d --build
curl http://127.0.0.1:8080/healthz
```

- 容器以 UID 10001 运行。Linux 上请执行 `sudo chown 10001 config.yaml && sudo chmod 600 config.yaml`，否则服务读不到配置。
- 无法访问 Docker Hub 或 Go 代理时，用环境变量 `GO_IMAGE`、`ALPINE_IMAGE`、`GOPROXY` 指定镜像源。
- 修改配置后执行 `docker compose restart`。加 `-check` 参数可只检查配置。
- compose 只监听本机。对外请放在 HTTPS 反向代理之后，上传限制至少 512 MB，读取超时建议 10 分钟以上。

## 模型与供应商

[models.json](models.json) 是唯一的模型清单，记录每个模型的参数范围和在各供应商的模型 ID。Go 服务、客户端界面和 Agent 工具读取同一份。

| 模型 | PPIO | Novita | 火山方舟 | PixVerse |
| --- | --- | --- | --- | --- |
| Nano Banana 2 | ✓ | ✓ | | |
| GPT Image 2 | | ✓ | | |
| Seedance 2.6、2.6 Flash、2.5 Flash | | | ✓ |
| Seedance 2.5 | ✓ | | ✓ |
| Seedance 2.0、2.0 Fast | ✓ | ✓ | ✓ |
| Seedance 2.0 Mini | ✓ | | ✓ |
| PixVerse V7 | | | | ✓ |
| Seed Audio 1.5 | | | ✓ | |

每个模型优先使用 `image.provider` 或 `video.provider`。该供应商没有这个模型或没填密钥时，使用火山方舟，前提是填写了 `volcengine` 密钥；PixVerse V7 用 `pixverse` 密钥。`prefer` 可以为单个模型指定供应商，例如 `image.provider` 是 ppio 时用 `prefer: { gpt-image-2: novita }` 开启 GPT Image 2。`hidden` 列出的模型不会提供，例如供应商账号还没开通的模型。`only` 可以把某个密钥限定在部分类型，例如 `only: { volcengine: [audio] }` 时火山方舟只用于 Seed Audio，只有火山方舟提供的 Seedance 模型不会出现。选择只取决于配置，请求失败时不会换供应商。`GET /v1/capabilities` 只列出当前配置能用的模型。

- PPIO 和 Novita 的参考素材先上传到 R2，再登记到素材库审核。内容相同的素材会复用已审核的编号，编号保存在 `assetCache` 指定的文件里。
- 火山方舟直接接收图片和音频，视频使用 24 小时有效的 R2 链接，任务结束后删除。服务重启会丢失待删除记录，请在 R2 为 `canvas-media-temporary/` 前缀设置几天后过期的规则。
- 火山方舟的 Seedance 2.5 和 2.6 需要先在控制台开通。
- GPT Image 2 走 Novita 的 OpenAI 兼容接口：没有参考图时文生图，有参考图时作为编辑，图片按文件上传。尺寸按面积取：1K 约一百万像素，2K 约四百万，4K 为模型上限，宽高由画幅算出（16 的倍数，长边不超过 3840）。质量分 low、medium、high，价格相差很大。OpenAI 将于 2027-02-10 停用 gpt-image-2，届时换成 Novita 已有的 gpt-image-2.6，只需改 models.json 一行。
- PixVerse V7 的参考素材先上传到 PixVerse 换取编号，不经过 R2。只有文字时文生视频；首帧模式只接受一张首帧（保留它的画幅，不支持尾帧）；其余为多参考，提示词按附件顺序把素材称为 `@ref1`、`@ref2`。时长 3–60 秒，必须指定。PixVerse 也按参考视频的时长收费，所以带参考视频时多预扣 30 秒，完成后按实际秒数结算。国内账号把 `origins.pixverse` 设为 `https://app-api.pixverseai.cn`，密钥和素材编号只在开通它的站点有效。

## 语音转文字

填写 `keys.aliyun`（阿里云百炼，北京地域的 API Key）后启用，模型是 `paraformer-v2`。它不是生成模型，所以不在 [models.json](models.json) 里，代码在 [transcript.go](transcript.go)。

- 录音先传到百炼的临时存储，再提交转写任务。它和模型同在北京，不用 R2，文件 48 小时后自动删除，期间不能手动删除。阿里云建议生产环境改用自己的 OSS，原因是上传凭证接口限 100 次/秒且不能扩容。
- 百炼只按说话的时长计费，静音和音乐不算。原价 0.00008 元/秒，约 0.29 元/小时。每个阿里云主账号每月有 36000 秒免费额度，1 日重置，所有调用方共用。
- 免费额度用完后会按原价扣费。只想用免费额度时，在百炼控制台「费用用量 → 免费额度」给 paraformer-v2 打开「用完即停」，之后的请求会失败并返回 `AllocationQuota.FreeTierOnly`。
- 日志里每次转写记一行 `transcript`，`speech` 是这次计费的秒数。

## 调用方配置

在客户端数据目录的 `.env` 中填写（浏览器版读取同一份）：

```sh
CANVAS_MEDIA_SERVICE_URL=https://gen.example.com
CANVAS_MEDIA_SERVICE_TOKEN=config.yaml 中的 token
```

公网地址必须使用 https，本机和内网可用 http。打包时设置 `BOHU_MEDIA_SERVICE_URL` 和 `BOHU_MEDIA_SERVICE_TOKEN`，安装后无需配置。安装包里的令牌可以被提取，请给它单独的令牌和每日上限。

优先级：`.env` 中的生成服务，本机保存的供应商密钥，安装包内置的生成服务。

## 唐伯虎账号付费

配置了 `accounts` 后，客户端可以不用服务令牌，直接带用户的唐伯虎设备令牌（`bd_` 开头）调用。费用从这个用户的**媒体积分**里扣，和大模型 Token 分开计算：

1. 生成前按 `prices` 算出价格，经官网后端在额度中心预扣。积分不够时返回 402，`error.code` 为 `insufficient_media_credits`，不会调用供应商。
2. 图片和音频：成功或 `uncertain` 时结算，失败时退回。
3. 视频：提交成功后记在 `ledger` 文件里；客户端查询到 `succeeded` 时按实际时长结算（不超过预扣），`failed` 时退回。用户只能查询自己提交的视频任务。
4. 语音转文字：先按录音全长预扣，完成后按说话时长结算。额度中心里类型是音频，名称以“语音转文字”开头。
5. 预扣 24 小时内没有结算的，额度中心会自动退回。

`GET /v1/capabilities` 会多返回 `prices`，客户端可以据此显示每次要花多少积分。

## 出海代理

Novita 和 Cloudflare R2 在海外。服务器访问不了时，给服务设置 `HTTPS_PROXY`，并用 `NO_PROXY` 让国内的 PPIO、火山方舟直连：

```sh
HTTPS_PROXY=http://127.0.0.1:27897
NO_PROXY=127.0.0.1,localhost,ppio.com,volces.com,aliyuncs.com,shinghan.com
```

## 接口

除 `/healthz` 外都需要 `Authorization: Bearer <token>`，令牌是 `clients` 里的服务令牌，或配置了 `accounts` 时用户的唐伯虎设备令牌。

| 接口 | 说明 |
| --- | --- |
| `GET /v1/capabilities` | 可用能力：`image`、`video`、`audio`、`transcript`、`references`，可用模型 `models`，以及 `prompts: "template"`（见下） |
| `POST /v1/images` | multipart：`request` 为 JSON（`prompt`、`model`、`aspectRatio`、`imageSize`、`quality`、`thinking`、`search`），`reference` 为按顺序的图片 |
| `POST /v1/videos` | 同上，JSON 为 `prompt`、`model`、`aspectRatio`、`resolution`、`durationSeconds`（`-1` 为自动）、`generateAudio`、`frames`（参考图作为首帧和尾帧）、`returnLastFrame` |
| `POST /v1/audio` | 同上，JSON 为 `prompt`、`format`（`mp3` 或 `wav`）、`speechRate`、`loudness`、`pitch`、`subtitles` |
| `POST /v1/transcripts` | 同上，JSON 为 `seconds`（录音时长，向上取整，最长 12 小时）、`speakers`（区分说话人），`reference` 为一份 MP3、WAV 或 M4A。结果是 `sentences`（毫秒时间、文字、说话人、逐字时间）和 `speechSeconds` |
| `GET /v1/videos/{id}` | `running`、`failed`，或 `succeeded` 与短期下载地址，可能带尾帧地址 `lastFrameUrl` 或失败原因 `reason` |

除 `prompt` 外的参数都可省略，视频还需要 `durationSeconds`。Seedance 2.5 和 2.6 系列有几条不同的规则：

- 首尾帧视频的画幅跟随首帧，`aspectRatio` 只能是 `auto`。
- 编辑或延长参考视频时，在提示词里写明，`aspectRatio` 用 `auto`，编辑时 `durationSeconds` 用 `-1`。
- 指定了具体画幅时，服务会声明这是参考生视频，避免被识别为编辑后才失败。

提示词里怎么称呼参考素材因模型而异（Seedance 写 `Image 2`，PixVerse 写 `@ref3`）。客户端可以在提示词里用 `⟦n⟧` 标出第 n 个附件，同时传 `template: true` 和按附件顺序的 `notes`（`name`、可选 `purpose`），由本服务按模型的写法展开，新模型不必发客户端新版。不传 `template` 时提示词原样使用。

生成和转写接口返回逐行 JSON，空行是心跳。`{"phase"}` 表示进度，最后一行是结果或 `{"error"}`。`kind` 为 `limited` 表示未受理、可稍后再试，`transient` 表示查询失败、可重试，`failed` 不应重试。`uncertain: true` 表示可能已计费，不要自动重新提交。服务从不重发付费请求，也不会切换到另一家供应商。

## 测试

```sh
go test ./...
```

macOS 上使用较旧的 Go 时，如果测试程序无法启动，加 `-ldflags=-linkmode=external`。

## 错误信息

失败时除了给用户看的 `message`，还会在 `detail` 里带上供应商的原始状态码、错误码和说明（签名链接替换为 `[link]`，最长 2000 字），客户端会原样交给 Agent，方便查错。供应商额度用完（错误里含 quota）按失败处理，不再报成限流。
