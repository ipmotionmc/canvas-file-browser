# 剪辑 *.cut 工程

`path` 是工程文件夹，例如 `样片.cut`。不存在时会新建。素材留在原处，工程只记录引用。用户能在打开的时间线上看到结果，每次 edit 可以一步撤销。

素材写相对于当前工作目录的路径，例如 `素材/镜头1.mp4`，需要是项目里已有的文件。时间线以帧计，先用 describe 取得 fps。

## describe
返回 fps、画幅、轨道、片段（id、from、durationInFrames、source、sourceStart、text）和转场。修改已有工程前先调用。

## edit
`input: { "steps": [ … ] }`，依次执行，自动保存。某一步失败就停下，返回已完成的数量和原因，不要重复已完成的步骤。

- `{ "op": "append", "source": "素材/镜头1.mp4", "in": 0.5, "out": 4 }`：接在轨道末尾，in、out 是素材里的秒数，可省略。图片用 `"seconds": 3`。视频的声音一起带上。拼接成片用它，不用自己算帧。
- `{ "op": "addClip", "source": "素材/配乐.mp3", "from": 0, "durationInFrames": 300 }`：放在指定位置，例如配乐。
- `{ "op": "addText", "text": "字幕", "from": 0, "durationInFrames": 60, "fontSize": 64, "verticalAlign": "bottom", "trackId": "…" }`：字幕放在单独的视频轨，先用 addTrack 新建。
- `{ "op": "addItem", "item": { "type": "shape", "shapeType": "rectangle", "fillColor": "#d6492f", "label", "trackId", "from", "durationInFrames", "transform" } }`：图形，例如人名条的底色。`type` 写 `adjustment` 并带上 `effects`，则作用于它下面所有轨道的画面。
- `{ "op": "addEffect", "itemId", "gpuEffectType": "gpu-glow", "params": {} }`：常用的有 gpu-glow、gpu-vignette、gpu-grain、gpu-gaussian-blur、gpu-saturation、gpu-contrast、gpu-temperature。
- `{ "op": "addKeyframe", "itemId", "property": "opacity", "frame": 0, "value": 0, "easing": "ease-out" }`：frame 从片段自己的开头算起，不能落在转场占用的部分，property 可用 x、y、width、height、rotation、opacity、volume。
- `{ "op": "addTrack", "kind": "video" }`：返回 trackId，新视频轨在画面最上层。
- `{ "op": "split", "id", "frame" }`、`{ "op": "trimStart" | "trimEnd", "id", "amount" }`（正数为剪短的帧数）、`{ "op": "moveItem", "id", "from", "trackId" }`、`{ "op": "removeItems", "ids": [] }`。
- `{ "op": "addTransition", "leftClipId", "rightClipId", "presentation": "fade", "durationInFrames": 15 }`：两段需相邻，且两边都有剪掉的余量可用，所以先掐头去尾。presentation 可用 fade、dissolve、wipe、slide、iris 等。
- `{ "op": "updateItem", "id", "updates": { "volume": -12 } }`：音量单位 dB，另有 fadeIn、fadeOut（秒）、text 等。
- `{ "op": "setTransform", "id", "transform": { "x", "y", "width", "height", "rotation", "opacity" } }`。

视频和它的声音相连（describe 里的 linked 相同）：split、trimStart、trimEnd、removeItems 会一起处理，不要再对声音做一遍；moveItem 要两个分别移动。缩短一段后，把它后面的片段、字幕逐个前移，配乐用 trimEnd 收到片尾。改动相邻片段可能去掉它们之间的转场，最后用 describe 核对，缺了再补。

一次调用里的后续步骤要用到前面新建的 id 时，分两次调用。

## export
`input: { "quality": "high" }`，只在用户要成片时调用。导出 MP4 到工程里的 `成片/`，返回文件名。

完成后用一两句话说明剪了什么、总长多少，不要罗列帧数。
