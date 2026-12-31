# 插件用插件，以及分享给同事

一个插件可以把自己的程序开放给别的插件用。唐伯虎只负责四件事：授权、选数据、接通、说明是谁。接通以后说什么，由提供的插件决定，唐伯虎不规定表、行这类概念。

例子：红娘工作台是一个只有界面的插件，客户资料存在星汉多维表格里。它在侧边栏的「插件」下面，和其他插件一样，也可以单独分享给同事。

## 清单

提供的插件：

```json
{ "id": "xinghan", "server": { "run": { } }, "provides": { "about": "读写多维表格里的数据", "docs": "agent/api.md" } }
```

使用的插件：

```json
{ "id": "matchmaker", "app": { "entry": "index.html" }, "uses": ["xinghan"] }
```

- `provides.about`：一句话，授权时给用户看。`provides.docs`：接口说明，给写插件的人和 Agent 看。需要同时有 `server`。
- `uses`：插件编号，最多 5 个。它带来权限点「使用其他插件」（`plugins`），安装时说明，随时可以关掉。
- 旧客户端不认识这两个字段，会忽略。

## 页面里怎么用

```js
const db = await bohu.use('xinghan')
await fetch(db.url('v1/ai/projects/…'), { method: 'POST', body: … })
new WebSocket(db.socket('ws/op'))
db.project.name                                  // 数据放在哪个项目
await bohu.use('xinghan', { choose: true })      // 换一个项目
```

`db.url()` 和 `db.socket()` 与 `bohu.server` 的写法、限制都一样：任意方法、流式响应、Range、大文件上传。页面关闭后地址失效。

第一次使用时，如果提供的插件有项目（`projects`），窗口会请用户选一个已有的项目或新建一个，之后记住。对方没有安装或停用时，窗口说明原因，并给出安装或启用的按钮，`bohu.use` 以同样的文字失败，页面应显示它并提供「重试」。

一个插件对同一个提供者只记一个项目，所有人和所有设备看到的是同一份数据。手机和同事不能选择，只能用已经选好的。

## 程序收到什么

转发的规则与插件自己的程序相同，见 [plugin-projects.md](plugin-projects.md)「本机程序」。页面自己写的 `X-Bohu-*` 头都会先去掉。

| 头 | 内容 |
| --- | --- |
| `X-Bohu-Token` | 密钥 |
| `X-Bohu-Project`、`X-Bohu-File` | 用户选的那个项目，写法不变 |
| `X-Bohu-Device` | `computer` 或 `phone` |
| `X-Bohu-From` | 使用的插件的编号。提供者自己的页面没有这个头 |
| `X-Bohu-User` | `owner` 是这台电脑的主人，包括主人自己的手机。其他值是一位同事的编号（UUID），以后不变 |
| `X-Bohu-User-Name` | 这个人的名字，经 `encodeURIComponent` |

程序仍然只让一个请求访问它头里的项目，其余由它决定，但有两条要守住：

- 同事不能得到主人在这台电脑上的权限。
- 带 `X-Bohu-From` 的请求，即使是主人发来的，也不能做超出「读写这个项目」的事。用的那个插件可能没有联网或运行程序的权限，不能让它借你的程序绕过去。星汉的做法是把它们都当作访客，自动化、密钥、数据库都不开放，只有名字仍是主人。

## 现在是谁

`await bohu.ready` 之后，`bohu.me` 是 `{ id, name, owner }`。主人的 `id` 是 `"owner"`，`owner` 为 `true`。同事的编号和名字不变，可以用来记「我负责的客户」。

`bohu.storage` 属于插件，不分人。要分开保存时，把 `bohu.me.id` 写进键名。

## 分享给同事

插件界面的菜单里有「分享给同事」。同事和电脑在同一个局域网，用电脑或手机的浏览器打开链接，填上名字，主人在电脑上核对数字后允许。

- 同事只能打开分享给他的插件。对话、文件、画布、别的插件、项目列表和设置都不能访问，新接口默认也不开放（`src/core/phone.ts` 的 `guestChannels`）。
- 主人切换项目不影响同事。
- 可以随时移除一位同事，或停止分享，对方立即断开。
- 与手机访问是两种通行证。允许同事不会让他得到手机访问的权限，关掉手机访问也不影响分享。
- 分享和链接里的编号记在 `guests.json`，重启客户端后自动恢复，直到用户停止或删除插件。插件停用时不监听端口，重新启用后恢复。手机访问仍然每次启动都是关的。
- 侧边栏里，正在分享的插件右边有标记。主人的名字在分享窗口里填，没有填就是电脑的用户名。
- 允许过的同事打开原来的链接就能进入，不用重新允许。电脑的局域网地址变了，要发新的链接，同事也要重新请求一次。

目前的限制：主人的电脑要开着并运行唐伯虎；局域网内是 HTTP，没有加密，不要用来传身份证号这类内容；只有 `app` 界面可以分享。

## 代码

| 位置 | 内容 |
| --- | --- |
| `src/core/plugins.ts` | `provides`、`uses`、权限点 `plugins`、`plugins.use` |
| `src/main/plugins/service.ts` | `use` 核对和记住选择，`route` 决定一个地址通向哪个程序 |
| `src/main/plugins/gateway.ts` | 转发，加上「从哪个插件来、是谁」 |
| `src/main/phone/` | 两种通行证，同事能调用什么 |
| `src/renderer/src/plugins/UsePlugin.tsx` | 选项目，说明对方不在 |
| `src/renderer/src/guest.tsx` | 同事看到的页面，里面只有插件 |
