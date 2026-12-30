---
title: 有独立界面的插件
description: 做一个挂在侧边栏里的小工具：独立界面、后台进程、主题语言和皮肤、手机访问、活动记录，附可以运行的例子。
order: 9
---

这类插件挂在侧边栏「插件」下面，点开占满右侧。它属于你，不属于任何项目，切换项目时继续运行，手机上也能打开。报价单、拍摄通告、番茄钟这样的小工具都适合。

要让某类文件有自己的界面，见[打开文件的插件](write-plugin.md)。

## 从想法到使用

```
源码目录（随便放哪） ──保存──> 开发版（侧边栏里带「开发版」） ──点「安装」──> 已安装的插件
```

1. **开始。** 展开侧边栏的「插件」，点「写一个插件」，给个名称，说说想要什么。也可以在对话里直接说「帮我写一个番茄钟插件」。要求可以不填，先建一个空白的自己写。
2. **写。** 唐伯虎在你选的位置建一个源码目录，并把它作为项目打开，你和 Agent 在里面写，和平时的项目一样。开发版同时出现在侧边栏，点开就是它自己的界面，每次保存都会更新。需要联网或后台运行时，界面上会列出权限，点「启用」后生效。
3. **调试。** Agent 会用内置浏览器打开开发版，自己看画面、点一点再改，你能在工作区看到它在做什么。哪里不对直接告诉它，它也能读到「活动记录」。
4. **安装。** 满意后点「安装」，看过权限清单再确认，更新时会标出新增的权限。已安装的插件是一份单独的副本，用自己的数据。之后继续改源码不会影响它，直到你点「更新安装」。

源码目录就是普通的项目文件夹，可以放进 Git，用别的编辑器打开，也可以有多段对话。以后想改，点插件右上角的「修改」就回到这个项目。

只有自己开发的插件有源码和「修改」。别人写好装进来的，点开就只有界面。

已经有源码时，在「插件」页点「打开源码目录」，或者直接把它作为项目打开，侧边栏会出现它的开发版。

## 源码目录

怎么安排、用什么语言、框架和构建工具都可以，React、Vue、TypeScript 都行。只有一个约定：**`plugin.json` 所在的文件夹就是会运行和安装的部分**，页面、后台程序和用到的文件都要在里面。

- 有构建步骤时，结果放在 `plugin`、`dist`、`build` 或 `out`，它们优先于其他位置。`node_modules` 留在外面。
- 用 Vite 时把 `base` 设为 `./`，`plugin.json` 放在 `public/`，会一起复制到 `dist/`。
- 界面可以跟随唐伯虎的外观，也可以完全用自己的风格。

## 用其他 Agent 或编辑器写

不在唐伯虎里写也一样。源码目录加入侧边栏并启用后，唐伯虎把 Agent 需要的东西放在 `.bohu/dev/`，这个文件夹不会进入 Git 和插件：

| 文件 | 内容 |
| --- | --- |
| `guide.md` | 完整的写法说明，和当前客户端版本一致 |
| `check.json` | 每次保存约三秒后自动检查的结果。`ok` 为 `true` 表示页面和后台都能正常运行 |
| `log.txt` | 开发版的输出、报错和调用记录，最新的在最后 |

`check.json` 里的 `url` 是开发版的本机地址，任何浏览器都能打开，方便截图和用开发者工具调试，保存后自动更新。打开后插件显示在一个外框里，Agent 需要直接操作页面时在地址后面加 `page/`，唐伯虎的内置浏览器会自动处理。它和侧边栏里的开发版共用数据和后台，加上 `?theme=dark` 可以看深色主题。这个地址只能在这台电脑上访问，请不要分享。

新建的源码目录带有 `AGENTS.md` 和 `CLAUDE.md`，在里面启动 Codex 或 Claude Code 就知道该怎么做。唐伯虎需要保持打开。

## 安装的位置

别人写好的插件，把文件夹放在这里即可：

| 系统 | 位置 |
| --- | --- |
| macOS | `~/Library/Application Support/canvas-file-browser/plugins/<编号>` |
| Windows | `%APPDATA%\canvas-file-browser\plugins\<编号>` |

唐伯虎会立即发现它，在侧边栏标上「待确认」。点开看过权限，再点「启用」。以后可以[单独关掉某项权限](plugins.md#权限)。

## 最小的例子

最小的插件只有两个文件，不需要构建。

`plugin.json`：

```json
{
  "id": "shot-list",
  "name": "待拍清单",
  "version": "0.1.0",
  "api": 1,
  "description": "随手记下要补拍的镜头",
  "app": { "entry": "ui/index.html" }
}
```

`ui/index.html`：

```html
<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="bohu.css">
<style>
  main { max-width: 560px; margin: 0 auto; padding: 24px 20px; display: grid; gap: 14px; }
  form { display: flex; gap: 8px; }
  input { flex: 1; min-width: 0; }
</style>
<main>
  <form><input required aria-label="镜头"><button class="primary">加入</button></form>
  <ul></ul>
</main>
<script src="bohu.js"></script>
<script>
  const list = document.querySelector('ul'), form = document.querySelector('form')
  async function read() {
    const found = (await bohu.files.list()).some(f => f.name === 'shots.json')
    if (!found) return { shots: [], revision: null }
    const { text, revision } = await bohu.files.read('shots.json')
    return { shots: JSON.parse(text), revision }
  }
  async function draw() {
    const { shots } = await read()
    list.replaceChildren(...shots.map(name => Object.assign(document.createElement('li'), { textContent: name })))
  }
  form.onsubmit = async event => {
    event.preventDefault()
    const { shots, revision } = await read()
    await bohu.files.write('shots.json', JSON.stringify([...shots, form[0].value]), revision)
    form.reset()
    draw()
  }
  bohu.on('change', draw)
  bohu.ready.then(draw)
</script>
```

`bohu.js` 和 `bohu.css` 由唐伯虎提供，直接引用。

## app 字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `entry` | 是 | HTML 页面的路径 |
| `background` | 否 | `true` 表示后台随客户端启动并一直运行，需要同时写 `main` |
| `phone` | 否 | `false` 表示不在手机上列出 |

其他字段见[编写插件](write-plugin.md)。独立界面不能申请 `project:read` 和 `project:write`。

## 什么时候运行

| 部分 | 启动 | 结束 |
| --- | --- | --- |
| 界面 | 第一次点开 | 关闭，或同时保留的界面超过 5 个。有未保存修改的会留下 |
| 后台，默认 | 页面第一次调用它 | 空闲 1 分钟后 |
| 后台，`background` | 客户端启动时 | 客户端退出。意外退出会自动重启，多次失败后停下并说明原因 |

修改开发版的文件后，后台重启，界面重新载入。有未保存的内容时只提示，仍然可以保存。能运行本机程序的开发版，每次改动都要确认，可以勾选不再确认。直接改动已安装的文件，需要重新确认。

## 后台程序

页面做不到的事交给后台，例如定时任务、没有跨域限制的网络请求。它是单独的 Node 进程，崩溃不影响唐伯虎。同一个插件的所有界面共用一个进程。

```js
import fs from 'node:fs/promises'

export default {
  // 可选。进程启动时执行一次。
  async start({ files, emit, signal }) {
    const timer = setInterval(() => emit('tick', Date.now()), 60_000)
    signal.addEventListener('abort', () => clearInterval(timer))
    console.log('后台已就绪')
  },
  // 页面里：await bohu.backend.call('count')
  methods: {
    async count(params, { files }) {
      const names = await fs.readdir(files)
      return names.length
    },
  },
}
```

- `files` 是页面 `bohu.files` 使用的文件夹，`data` 是只有后台能看到的文件夹，其他位置不能读写。
- 自动检查也会启动一次后台，数据是空的，这时 `trial` 为 `true`。真正发送、下载或收费的事请跳过。
- `emit` 发出的事件，电脑和手机上打开的界面都会收到，用 `bohu.on(名称, fn)` 接收。没有界面打开时事件会丢失，要保留的内容请写进文件。
- `notify(标题, 内容)` 弹出系统通知，界面关着时也有效，不用申请权限，每分钟最多三条，用户可以关掉。点击通知会打开插件。

### 在不同系统上运行

后台运行在唐伯虎自带的 Node 里，同一份代码在 macOS 和 Windows 上都能用，多数插件不用适配。需要留意的是：

- 路径用 `node:path` 的 `join` 拼接，不要手写 `/` 或 `~`。
- 启动本机程序用 `spawn(程序, [参数])`，不要拼接 shell 命令。FFmpeg 用环境变量 `BOHU_FFMPEG`，两个系统都有。
- 避免需要编译的 npm 包。必须自带程序时，每个系统各放一份，按 `process.platform` 选择。
- 收尾写在 `signal` 的 `abort` 里，两个系统都会触发。
- 只能支持一个系统时，在 `plugin.json` 写 `"platforms": ["darwin"]`，其他系统上会说明原因，不会启动。

## 主题、语言和皮肤

外观由唐伯虎统一决定。切换主题、皮肤、语言或字号时，打开着的插件马上跟着变，不会重新载入。只用变量、不写死颜色，换了皮肤也会适用。

<!-- plugin-look -->

- 引入 `bohu.css` 后，按钮、输入框和表格与唐伯虎一致。它的规则优先级为零，你写的样式总会生效。主要按钮写 `class="primary"`，卡片写 `class="card"`。
- `bohu.t({ "zh-CN": "保存", "zh-TW": "儲存", "en": "Save" })` 按当前语言返回一种文字。
- `bohu.look` 是当前的 `{ theme, locale, skin, motion, tokens }`。变量会自动更新，用画布绘图或用了 `bohu.t` 时，在 `bohu.on('look', fn)` 里重画。
- 插件的名称和说明写在 `locales` 里翻译，例如 `"locales": { "en": { "name": "Shot list" } }`。

## 页面接口

先等待 `await bohu.ready`，返回值里的 `device` 是 `"computer"` 或 `"phone"`。路径相对于插件自己的数据文件夹，第一次打开时是空的。

<!-- plugin-app-calls -->

另外还有 `bohu.url(path)`、`bohu.save(path, blob, 进度回调)`，以及 `change`（文件在别处修改）和 `storage`（设置在别处修改）两个事件。选择文件用 `<input type="file">`。

## 在手机上用

开启[手机访问](phone.md)后，在手机的「更多」里能看到已启用的插件。它们和电脑共用数据和后台。

- 按 375 像素宽设计，底部留出 `env(safe-area-inset-bottom)`。
- 写入时传入读取得到的 `revision`，两边同时修改时不会互相覆盖。
- 启用、停用、编写和删除只能在电脑上操作。

## 活动记录和排错

插件右上角的「活动记录」列出打开、调用、写入、后台输出和报错，也会标出来自手机的操作。记录只保存在这台电脑上，插件改不了，每个插件最近 500 条。

| 现象 | 怎么处理 |
| --- | --- |
| 侧边栏显示「有问题」 | 点开查看原因，通常是 `plugin.json` 的字段写错，或引用的文件不存在 |
| 显示「待确认」 | 插件是新的，或内容、权限变了。点开确认 |
| 后台已停止 | 在活动记录里看报错，修正后从「更多」里启动后台 |
| 想让 Agent 修 | 点「修改」并描述问题，它可以读取这份活动记录 |

在「插件」里可以删除已安装的插件。它会移到废纸篓，数据另外保留在 `用户数据/plugin-data` 里，从同一份源码重新安装时恢复。开发版只会从列表移除，源码不动。
