# 使用统计

客户端匿名上报使用次数，下载由官网后端计数，都在额度中心控制台的「使用统计」里查看。不经过 Google。

```
客户端 ──> 官网后端 /canvas/api/device/reports ──> 额度中心 POST /api/v1/stats ──> 控制台「使用统计」
下载按钮 ──> 官网后端 /canvas/api/download/… ──┘
```

官网本身的访问量用 Google Analytics，见 [website/README.md](../website/README.md)。

## 上报什么

| 事件 | 什么时候 | 附带 |
| --- | --- | --- |
| `app_open` | 打开客户端；一直开着时，每天第一次回到窗口 | |
| `sign_in` | 登录唐伯虎账号成功 | |
| `chat_start` | 新对话的第一条消息 | Codex 或 Claude、模型 |
| `generation_start`、`generation_end` | 生成任务开始、结束 | 图片、视频或音频，模型，成功或失败，用时（秒） |
| `update_done` | 更新后第一次打开 | 原来的版本 |
| `error` | 对话或生成失败、更新包没下载完、崩溃、窗口没有响应 | 只有类别，没有报错文字 |
| `download` | 官网的下载跳转 | 平台、版本 |

每批上报还带客户端版本、系统（mac、windows）和一个随机的安装编号。编号在本机随机生成，和电脑、账号都没有关系。请求不带登录令牌。

不上报对话、提示词、文件名、路径、项目名、账号和报错文字。不认识的模型名记为 `other`，因为自己起的名字可能透露身份。官网后端只收上表里的事件和取值，其他的丢弃，所以两边的清单要一起改：`src/core/usageReports.ts` 和 `services/site/reports.go`。

## 告知和关闭

- 默认开启。第一次打开时画布下方有一条说明，点「知道了」或显示满 10 秒之后才会发出第一条。
- 「设置 → 问题反馈 → 匿名使用统计」可以关闭。关闭会删除安装编号和还没发出的上报，再次打开时用新的编号。
- 开发运行（`npm run dev`）、浏览器版和手机不上报。

## 怎么发

`usage-reports.json` 在用户目录里，存开关、编号和还没发出的上报。每分钟发一次，每次最多 50 条。发不出去就留着，最多 300 条、72 小时。官网后端先放进内存队列，每 10 秒转给额度中心，额度中心不可用时最多留 5000 条。每条都有唯一编号，重发不会重复计数。

## 开启

1. 部署带「使用统计」的额度中心，在控制台「应用」里给唐伯虎官网勾选「写入使用统计」。
2. 部署官网后端，环境变量加 `USAGE_REPORTS=1`。没有这一项时，上报接口返回 404，客户端会把上报留到下次再试。
3. 导入以前的下载次数：在服务器上运行额度中心的 `stats downloads --app <应用名称> /srv/canvas-replay/admin/counts.json`，可以重复运行。

测试：`tests/usageReports.test.mts`、`services/site/reports_test.go`、`scripts/test-usage-reports.cjs`。
