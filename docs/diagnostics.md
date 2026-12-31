# 诊断日志

这是用户自己发来的日志。自动上报的匿名次数是另一件事，见 [usage-statistics.md](usage-statistics.md)。

用户遇到卡顿、报错或闪退时，在「设置 → 问题反馈」点「打包诊断日志」，「下载」文件夹里会出现一个 `bohu-diagnostics-版本-时间.zip`，由用户自己发给我们。日志只存本机，不会自动上传。浏览器版和手机上没有这个入口。

## 压缩包里有什么

| 文件 | 内容 |
| --- | --- |
| `problem.txt` | 用户填写的问题描述，没填就没有 |
| `computer.json` | 版本、系统、CPU、内存、屏幕、显卡加速状态，打包时各进程的 CPU 和内存 |
| `logs/日期.log` | 每天一份日志 |

## 日志记什么

每行是「时间 级别 [来源] 内容 {数据}」。

| 来源 | 内容 |
| --- | --- |
| `app` | 启动、退出、睡眠和唤醒、显卡加速状态 |
| `load` | 每 5 分钟一次：各进程的 CPU（占一个核心的百分比）和内存、空闲内存 |
| `slow` | 卡顿，见下 |
| `crash` | 页面或子进程意外退出 |
| `agent`、`media` | 对话和生成任务的状态变化、用时、模型、失败原因 |
| `window` | 界面里的报错和警告 |
| 其他 | 主进程原有的 `console.warn` 和 `console.error`，来源取自开头的 `[名字]` |

不记对话内容、标题和提示词。密钥、令牌和邮箱替换为 `***`，用户目录替换为 `~`。报错里可能有文件名。

## 怎么看卡顿

`slow` 每 10 秒最多一行，只在卡的时候写：

- `window`：界面线程。`longest` 是最长一次没有响应的毫秒数，`busy` 是 10 秒内的总和，`input` 是按键或点击等了多久。`frame` 是最慢的一帧，`scripts` 写出占用最多的函数，`layout` 是样式和排版用的时间。`elements`、`rows`、`messages` 是页面元素、对话行数和消息数，用来区分电脑慢和内容太多。
- `main process`：主进程。所有按键和点击都经过它，它忙时整个窗口不动。
- `window does not answer`：窗口完全没有响应，恢复时另记一行。

## 清理

启动时和之后每 6 小时清理一次：删除 14 天以前的，再从最旧的删起，直到总共不超过 50 MB。单个文件超过 5 MB 时另起一份。连续重复的内容合并成一行。

代码：`src/main/diagnostics/`、`src/renderer/src/diagnostics.ts`、`src/renderer/src/preferences/Feedback.tsx`。测试：`tests/diagnostics.test.mts`、`scripts/test-diagnostics.cjs`。
