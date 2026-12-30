# 技能

技能是一个文件夹，里面的 `SKILL.md` 告诉 Agent 一类任务怎么做。它只在选用它的那一轮对话里生效，不改变工具权限和系统提示词。

## 放在哪里

| 来源 | 位置 | 使用前 |
| --- | --- | --- |
| 项目 | `项目/.bohu/skills/<名称>/` | 第一次使用前确认，内容变化后重新确认 |
| 我的 | `用户数据/skills/<名称>/` | 直接可用 |
| 官方 | 仓库的 `skills/<名称>/`，随客户端安装 | 直接可用 |

文件夹重名时，项目的优先，其次是我的，最后是官方的。还没确认的项目技能不会顶替别的技能。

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
- 其他文件头字段会保留，但不起作用。文档不能给自己声明采集等应用能力，这些写在 `src/core/skills.ts` 里。

## 新建和导入

- **新建**：在技能中心填写，选择保存到「我的」或当前项目。
- **让 Agent 来写**：使用官方技能[写一个技能](../skills/write-skill/SKILL.md)，写到项目的 `.bohu/skills/`。
- **导入**：选一个技能文件夹，或装着多个技能的文件夹，文件会一起复制到「我的」。也可以只导入一个 `SKILL.md`。
- **存为个人技能**：把项目里的技能复制到「我的」，所有项目都能用。

删除会移到废纸篓。浏览器版没有废纸篓，移到 `用户数据/removed-skills/`。

以前保存在界面里的个人技能，第一次打开新版本时会自动变成文件夹。原记录以 `workbench.personal-skills.v1.moved` 保留。

## Agent 收到什么

说明文字随本轮消息发送，并保存在对话记录里，之后修改技能不影响已经发出的内容。

技能带有其他文件时，消息里会附上文件夹的位置。Claude Code 读取这个文件夹不用再批准，运行脚本仍按操作授权处理。对话记录只保存技能的编号，不保存本机路径。

选用之后、发送之前，如果项目技能的文件有变化，这条消息不会发出，需要重新选择并确认。

## 官方技能

改官方技能只需改 `skills/` 里的文件。`src/core/skills.ts` 的 `abilities` 决定它的分类、顺序、产物标签，以及有没有链接框、画幅等界面。

- 官方技能目前只能有 `SKILL.md`：安装包是一个整体文件，Agent 读不到里面的附件。
- 「从分镜到成片」和「从评论到分镜」的说明与表格旁按钮使用的文字相同，由测试保证一致。
- 单独发布和后台更新还没有做，现在随客户端版本更新。

云端工作区没有本地文件夹，个人技能仍保存在浏览器里，只有文字。

## 代码

| 文件 | 职责 |
| --- | --- |
| [src/core/skills.ts](../src/core/skills.ts) | 类型、官方技能的界面设置和顺序 |
| [src/core/skillDocument.ts](../src/core/skillDocument.ts) | 读写 `SKILL.md` |
| [src/main/skills/store.ts](../src/main/skills/store.ts) | 三个来源、确认、导入、迁移 |
| [src/renderer/src/workbench/skillCatalog.ts](../src/renderer/src/workbench/skillCatalog.ts) | 界面里的列表和确认框 |

```sh
node --experimental-transform-types --import ./tests/register.mjs --test tests/skillStore.test.mts tests/skillDocument.test.mts
npm run build
node_modules/.bin/electron scripts/test-skills.cjs
```
