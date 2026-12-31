# 使用统计

客户端匿名上报使用次数，下载由官网后端计数，都存在官网后端，在官网后台 `https://www.shinghan.com/canvas/admin/` 查看。不进额度中心，也不发给第三方。

```
客户端 ──> /canvas/api/device/reports ──┐
                                        ├─> 官网后端 stats.sqlite ──> 官网后台「使用统计」
下载按钮 ──> /canvas/api/download/… ────┘
```

官网的访问量不统计。

后台的「作品分享」页显示用户发布成链接的作品、占用空间和举报，说明见[作品分享](../services/site/works/README.md)，和匿名统计分开。

## 谁能看

管理员就是被授权的官网账号，用平时的账号登录，账户页下方会出现「后台」。没有权限的账号打不开。授权只能在服务器上做，网页上没有入口：

```bash
DATA_DIR=<数据目录> ./site admin add <邮箱>      # 这个邮箱要先在官网注册
DATA_DIR=<数据目录> ./site admin remove <邮箱>
DATA_DIR=<数据目录> ./site admin list
```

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

## 怎么发，怎么存

客户端把开关、编号和还没发出的上报存在用户目录的 `usage-reports.json`。每分钟发一次，每次最多 50 条。发不出去就留着，最多 300 条、72 小时。每条都有唯一编号，重发不会重复计数。

官网后端不保存单条上报，收到时直接累加成当天的次数，长期保留。另外只记哪个安装编号在哪天用过，保留 90 天，用来算在用数和留存。数据在单独的 `stats.sqlite`，不和用户放在一起；文件打不开时只有统计停用，网站照常。每天最多计入 20 万条。

上报来自用户的电脑，可以伪造，只用来看趋势。老用户第一次用上带统计的版本时，也算作新增安装。

## 上线

1. 部署官网后端。第一次启动会建好 `stats.sqlite`，并给用户表加一列 `admin`。
2. 导入以前的下载次数：`DATA_DIR=<数据目录> ./site stats downloads <counts.json>`，可以重复运行。原文件 `/srv/canvas-replay/admin/counts.json` 只有 root 能读，先复制一份给服务的用户。
3. `site admin add` 授权管理员，再发布页面：`npm run site:page -- admin` 和 `-- account`。
4. 发布新版客户端。先于官网后端发布也没关系，上报会留到下次再试。

上面的命令要用服务自己的系统用户运行（`runuser -u bohu-site`），否则新建的文件服务写不了。

测试：`tests/usageReports.test.mts`、`tests/adminStats.test.mts`、`services/site/*_test.go`、`scripts/test-usage-reports.cjs`。
