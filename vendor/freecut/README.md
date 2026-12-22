# 剪辑器

剪辑台的界面是 [FreeCut](https://github.com/walterlow/freecut)（MIT）。这里只有我们的改动，源代码在构建时按 [upstream.json](upstream.json) 里的提交下载，不放进仓库。

```sh
npm run editor:build   # 下载、构建并留下源代码，方便接着改
npm run build          # 需要时自动构建，之后使用缓存
```

第一次构建需要联网，约 20 秒。结果缓存在 `.cache/editor`，这个目录里的文件或上游的提交变化后才会重新构建。依赖按上游的锁文件安装，不运行任何安装脚本。开发时没有网络，应用照常启动，只有剪辑台显示提示。打包时构建失败会直接报错。

| 文件 | 作用 |
| --- | --- |
| `boot.ts`、`editor.tsx` | 启动、自动保存、窄窗口布局，代替上游的首页和路由 |
| `env.js` | 页面和每个后台线程最先运行，补上沙箱里没有的东西，按需读取大文件 |
| `workspace.ts`、`handles-db.ts` | 把上游要的工作区文件夹映射到 `*.cut` |
| `picker.ts` | 从项目里选素材 |
| `commands.ts` | 对话可以做的操作，以及旧工程的转换 |
| `theme.ts`、`bohu.css`、`fonts.ts` | 跟随应用的颜色，使用本机字体 |
| `zh.json`、`names.json` | 上游没有翻译的文字 |
| `patches.ts` | 对上游源代码的小改动，构建时替换 |
| `lazy.ts` | 效果和转场用到时才编译，否则每次打开要占用显卡几秒 |
| `noai.ts` | 代替需要另外下载的本机模型，相关入口已隐藏 |

## 更新上游

1. 把 `upstream.json` 的 `commit` 换成新的提交，运行 `npm run editor:build`。
2. `patches.ts` 里有改动对不上时，构建会失败并指出是哪一条。按新代码改好，或删掉已经不需要的。
3. 运行 `npm run build` 和 `node_modules/.bin/electron scripts/test-cut.cjs`，再打开看一遍。

界面里用到的开源软件及许可在构建时汇总到 `LICENSES.txt`，随应用一起分发。其中 mediabunny 及其编解码器采用 MPL-2.0，没有修改过，文件里注明了源代码地址。
