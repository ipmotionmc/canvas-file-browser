---
title: 编写插件
description: 插件的文件结构、plugin.json 字段、页面接口和后台程序，附一个可以运行的例子。
order: 10
---

这一页介绍打开某类文件的插件。挂在侧边栏里的小工具见[有独立界面的插件](plugin-apps.md)。

一个插件是一个文件夹，至少包含 `plugin.json` 和一个 HTML 页面。不需要构建，直接写 HTML、CSS 和 JavaScript。不能从网络加载脚本，用到的库请放进文件夹。

写好后放到 `项目/.bohu/plugins/<编号>`，再到「插件」里启用，见[使用插件](plugins.md)。

## 最小的例子

文件夹名称要和编号一致：

```
shots/
├── plugin.json
└── ui/
    └── index.html
```

`plugin.json`：

```json
{
  "id": "shots",
  "name": "镜头列表",
  "version": "0.1.0",
  "api": 1,
  "views": [
    { "id": "main", "title": "镜头", "entry": "ui/index.html", "files": ["*.shots"], "create": "镜头列表" }
  ]
}
```

`ui/index.html`：

```html
<!doctype html>
<meta charset="utf-8">
<style>
  body { margin: 0; padding: 24px; background: var(--bg); color: var(--text); font: 14px/1.6 system-ui; }
</style>
<ul id="list"></ul>
<script src="bohu.js"></script>
<script>
  async function show() {
    await bohu.ready
    const { text } = await bohu.files.read()
    document.getElementById('list').replaceChildren(...text.split('\n').filter(Boolean).map(line => {
      const item = document.createElement('li')
      item.textContent = line
      return item
    }))
  }
  show()
  bohu.on('change', show)
</script>
```

`bohu.js` 由唐伯虎提供，不要自己创建。

## plugin.json 字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 2 到 40 位小写字母、数字和短横线，与文件夹同名 |
| `name` | 是 | 显示的名称 |
| `version` | 是 | 形如 `0.1.0` |
| `api` | 是 | 固定为 `1` |
| `description` | 否 | 一句话说明 |
| `locales` | 否 | 其他语言的名称和说明，例如 `{ "en": { "name": "Shots" } }` |
| `views` | 三选一 | 打开文件的界面。和 `app`、`presets`、`extends` 至少要有一项 |
| `app` | 三选一 | 挂在侧边栏里的[独立界面](plugin-apps.md) |
| `projects` | 否 | 让一种文件夹成为项目，由插件的界面打开，例如 `[{ "id": "base", "title": "星汉多维表格", "entry": "ui/index.html", "files": ["*.shing"], "create": "新建星汉多维表格" }]`。`tabs` 让其中每项内容开成一个标签，`agent` 让项目里的对话能使用它 |
| `presets` | 三选一 | 为其他插件提供数据，例如CSV 表格的取材预设 |
| `look` | 否 | 图标、配图和颜色：`{ "icon": "icon.svg", "cover": "cover.svg", "color": "#3f86c9" }` |
| `permissions` | 否 | 需要的[权限](plugins.md#权限)，只写确实用到的。用户可以单独关掉其中一项，插件要能说明缺少什么 |
| `main` | 否 | 后台程序，形如 `main.mjs` |
| `server` | 否 | 自带的本机程序，每个系统一份，例如 `{ "run": { "darwin-arm64": "bin/server" } }`。等同于 `process` 权限 |
| `signIn` | 否 | 要在系统浏览器里登录的网站，例如 `["https://www.example.com"]`。登录用 `bohu.ui.signIn`，凭证由自己的本机程序保管 |
| `uses` | 否 | 用到的其他插件，例如 `["xinghan"]`，见[使用其他插件](write-plugin.md#使用其他插件) |
| `provides` | 否 | 让其他插件使用自己的本机程序：`{ "about": "一句话", "docs": "api.md" }`，需要同时有 `server` |
| `extends` | 否 | 给其他插件添加内容，例如给表格加一种列，见[扩展其他插件](write-plugin.md#扩展其他插件) |
| `points` | 否 | 让其他插件扩展自己，见[扩展其他插件](write-plugin.md#扩展其他插件) |
| `requires` | 否 | 最低需要的唐伯虎版本，例如 `0.2.0`。版本不够时会提示更新客户端 |
| `platforms` | 否 | 只支持部分系统时填写，例如 `["darwin"]`。可选 `darwin`（macOS）、`win32`（Windows）、`linux` |

`views` 里每一项的字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id`、`title` | 是 | 编号和标题 |
| `entry` | 是 | HTML 页面的路径 |
| `files` | 三选一 | 按文件名匹配，例如 `["*.srt"]` |
| `folders` | 三选一 | 把匹配的文件夹当成一个整体，例如 `["*.cut"]` |
| `folderWith` | 三选一 | 包含这个文件的文件夹当成一个整体 |
| `thumbnail` | 否 | `{ "entry": "ui/thumb.html" }` 用页面绘制；文件夹还可以用 `{ "file": "cover.jpg" }` |
| `create` | 否 | 在新建菜单里增加一项。新文件是空的，页面要能处理 |
| `readonly` | 否 | `true` 表示只能查看 |

## 页面接口

先等待 `await bohu.ready`，它返回 `{ target, theme, locale, readonly }`。路径相对于打开的文件夹。有 `project:read` 权限时，可以用 `project:素材/a.mp4` 访问项目里的其他文件。

<!-- plugin-calls -->

另外还有：

| 接口 | 说明 |
| --- | --- |
| `bohu.url(path?)` | 文件地址，可用于图片、视频、音频和 `fetch` |
| `bohu.thumb(path, 尺寸)` | 图片或视频的小图地址 |
| `bohu.save(path, blob, 进度回调)` | 写入任意大小的文件，例如导出的视频 |
| `bohu.thumbnail(canvas 或 SVG)` | 在缩略图页面里调用，10 秒内完成 |
| `bohu.on('change', fn)` | 当前文件被别处修改，应重新读取 |
| `bohu.on('theme', fn)` | 深浅主题切换 |
| `bohu.on('look', fn)` | 主题、语言、皮肤或字号变化，见[主题、语言和皮肤](plugin-apps.md#主题-语言和皮肤) |

颜色使用 CSS 变量 `--bg`、`--panel`、`--text`、`--muted`、`--line`、`--accent`、`--danger`，会随主题变化。

## 使用其他插件

界面可以用已安装插件的程序来存取数据，例如用[星汉多维表格](plugins.md)保存客户资料。在 `plugin.json` 里写 `"uses": ["xinghan"]`，然后：

```js
const db = await bohu.use('xinghan')
const response = await fetch(db.url('…'))
const socket = new WebSocket(db.socket('…'))
```

第一次使用时，窗口会请用户选择或新建一个项目来放数据，之后一直用它。能请求什么由对方决定，写在它的接口说明里。对方没有安装时，窗口会提示安装，`bohu.use` 以同样的原因失败，页面应显示原因并提供重试。

`await bohu.ready` 之后，`bohu.me` 是正在使用的人：`{ id, name, owner }`。用户把插件分享给同事后，同事的编号和名字不变。`bohu.storage` 不分人。

## 扩展其他插件

插件可以给别的插件添加内容，例如给[星汉多维表格](tables.md)加一种列：

```json
"extends": [{
  "point": "xinghan/field", "version": 1, "id": "rating", "title": "评分",
  "data": { "typeKey": "rating", "name": "评分", "baseType": "number", "editor": { "view": "editor" } },
  "pages": { "editor": "ui/index.html" }
}]
```

能扩展什么、`data` 怎么写，由对方的说明决定，唐伯虎按对方给的格式核对。写错的一项不生效，原因写在插件详情里。只有 `extends` 的插件不需要 `views` 和 `app`。

扩展的界面在对方的界面里打开，但仍在自己的沙箱里。它读不到对方的文件，双方只能互发消息：

```js
const { context, on, send } = await bohu.extension   // 不是这样打开时是 null
on('value', (value) => { … })
send('save', 5)
```

它可以用自己的 `bohu.storage`、`bohu.files`、`bohu.backend`，以及提示、复制和下载。其余 `bohu.ui` 接口属于外面的插件。

要让别人扩展自己的插件，在 `plugin.json` 里写 `points`：

```json
"points": [{ "id": "field", "version": 1, "title": "字段", "data": "points/field.schema.json", "pages": true, "gives": "读写用到它的那一格", "docs": "points/field.md" }]
```

`data` 是 JSON Schema，`gives` 在用户安装扩展前显示，会让已有扩展不能用时才把 `version` 加一。然后在界面里打开它们：

```js
const list = await bohu.extensions.list('field')
const page = await bohu.extensions.open(list[0].key, 'editor', { context: { value } })
box.append(page.frame)
page.on('save', (value) => { …; page.close() })
bohu.on('extensions', reload)   // 安装、停用或更新以后
```

编辑一份内容时，可以用 `bohu.extensions.dialog` 把扩展的界面放到整个窗口的正中。标题栏和按钮由唐伯虎画，用户点了什么由你的插件处理：

```js
const dialog = await bohu.extensions.dialog(list[0].key, 'editor', {
  title: '画板', width: 1120, height: 680, context: { value },
  user(what, id) {
    if (what === 'action' && id === 'save') dialog.send('save')
    if (what === 'close') dialog.close()          // 不调用就一直开着
  },
})
dialog.set({ status: '未保存', actions: [{ id: 'save', label: '保存', primary: true }] })
```

想让用户也能写扩展，给扩展点加上 `docs` 和 `kit`。`kit` 是一个文件夹：`starter/` 是能直接运行的小例子，`try.html` 是你的一个页面，把正在写的扩展用起来。「让 Agent 写一个」里就会多出这一项，你的界面也可以用 `bohu.extensions.write('field')` 直接打开它。

关闭前要问一句，用 `await bohu.ui.confirm({ title, detail, action, stay })`。只是改一段文字时，用 `await bohu.ui.editText({ title, text })`，返回保存的文字，没有保存是 `null`。

## 后台程序

只有页面做不到的事才需要后台，例如调用 FFmpeg。它在独立进程里运行：

```js
export default {
  methods: {
    async export({ name }, { target, project, data, emit, signal }) {
      emit('progress', 0.5)
      return { ok: true }
    },
  },
}
```

- 页面用 `bohu.backend.call('export', { name })` 调用，用 `bohu.on('progress', fn)` 接收进度。
- `target` 是打开的文件或文件夹，`data` 是插件自己的可写目录，`signal` 在页面关闭时中止。
- 只能读写 `target`、`data` 和获准的项目目录。
- 空闲 1 分钟后会结束，不要把状态只放在内存里。
- 有 `process` 权限时，可以用环境变量 `BOHU_FFMPEG` 和 `BOHU_FFPROBE`。

## 检查清单

- 能处理空文件、格式错误和读取失败，不丢弃用户原有的内容。
- 写入时传入读取得到的 `revision`，避免覆盖别处的修改。
- 适配窄窗口和深色主题，按钮可以用键盘操作。
- 不使用 `alert`、`confirm`、`prompt`、`localStorage` 和 cookie，它们在插件里不可用。
