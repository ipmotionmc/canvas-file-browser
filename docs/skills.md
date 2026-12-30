# 技能

技能是一个文件夹，里面的 `SKILL.md` 告诉 Agent 一类任务怎么做。它只在选用它的那一轮对话里生效，不改变工具权限和系统提示词。

客户端不会自动启用任何技能。Agent 能做什么写在工具说明里（采集在 `src/main/douyin/agent.ts`，生成和剪辑在 `src/main/media/contracts.ts`），不依赖技能。技能补充的是做法和标准，例如成片审阅要求看过画面再下结论，由用户决定要不要装。

## 放在哪里

| 来源 | 位置 | 使用前 |
| --- | --- | --- |
| 项目 | `项目/.bohu/skills/<名称>/` | 第一次使用前确认，内容变化后重新确认 |
| 我的 | `用户数据/skills/<名称>/` | 直接可用 |

文件夹重名时项目的优先。还没确认的项目技能不会顶替「我的」。

随客户端附带的技能库在仓库的 `skills/`，只供安装，见下面的「技能库」。

放进文件夹就能用，修改后立即生效。技能中心和对话框的 `/` 菜单都会重新读取。文件有问题的技能仍会列出，并说明原因。

## 格式

```
short-video-hook/
  SKILL.md        必需
  references/     资料，按需读取
  scripts/        可重复运行的脚本
  assets/         模板和素材
```

```yaml
---
name: short-video-hook
description: 检查短视频开头三秒，给出三个改法。
metadata:
  display-name: 开头三秒
---
```

- `name` 用小写字母、数字和短横线，最多 64 个字符。`description` 最多 1024 字。
- `metadata.display-name` 是列表里显示的名称，可以省略。
- 正文最多 48,000 字，`SKILL.md` 最大 160 KB，整个文件夹最多 500 个文件、100 MB。
- 不能包含符号链接。
- 其他文件头字段会保留，但不起作用。

## 新建和导入

- **新建**：在技能中心填写，选择保存到「我的」或当前项目。
- **让 Agent 来写**：把格式和位置（`src/core/skills.ts` 的 `skillGuide`）附到对话里，由 Agent 写到项目的 `.bohu/skills/`。
- **导入**：选一个技能文件夹，或装着多个技能的文件夹，文件会一起复制到「我的」。也可以只导入一个 `SKILL.md`。
- **存为个人技能**：把项目里的技能复制到「我的」，所有项目都能用。

删除会移到废纸篓。浏览器版没有废纸篓，移到 `用户数据/removed-skills/`。

以前保存在界面里的个人技能，第一次打开新版本时会自动变成文件夹。原记录以 `workbench.personal-skills.v1.moved` 保留。

## Agent 收到什么

说明文字随本轮消息发送，并保存在对话记录里，之后修改技能不影响已经发出的内容。

技能带有其他文件时，消息里会附上文件夹的位置。Claude Code 读取这个文件夹不用再批准，运行脚本仍按操作授权处理。对话记录只保存技能的编号，不保存本机路径。

选用之后、发送之前，如果项目技能的文件有变化，这条消息不会发出，需要重新选择并确认。

## 技能库

`skills/` 里的技能列在技能中心的「可以安装」里。

- 安装就是把整个文件夹复制到「我的」，之后可以随意修改。删除后可以再次安装。
- 在 `/` 菜单里输入名称也能找到，选中后安装并直接用于本轮。没有输入时只列已安装的，一个都没装时列出全部。
- 客户端更新后，技能库里的内容和安装时不同，就提示「有新版本」，由用户决定是否更新。改过的技能更新前会确认，原来的版本移到废纸篓。
- 手机上看不到技能库，安装要在电脑上操作。
- 新增或修改技能只需改 `skills/` 里的文件。显示顺序在 `src/core/skills.ts` 的 `order`，没列出的排在最后。不要在技能里写死工具的数量、时长等限制，以免比工具实际支持的更窄。

## 云端工作区

云端工作区没有本地文件夹，个人技能仍保存在浏览器里，只有文字。

## 代码

| 文件 | 职责 |
| --- | --- |
| [src/core/skills.ts](../src/core/skills.ts) | 类型、写技能的说明、表格旁按钮的任务文字 |
| [src/core/skillDocument.ts](../src/core/skillDocument.ts) | 读写 `SKILL.md` |
| [src/main/skills/store.ts](../src/main/skills/store.ts) | 来源、确认、导入、安装和更新、迁移 |
| [src/renderer/src/workbench/skillCatalog.ts](../src/renderer/src/workbench/skillCatalog.ts) | 界面里的列表和确认框 |

```sh
node --experimental-transform-types --import ./tests/register.mjs --test tests/skillStore.test.mts tests/skillDocument.test.mts
npm run build
node_modules/.bin/electron scripts/test-skills.cjs
```
