// node --experimental-transform-types --import ./scripts/register-types.mjs scripts/build-showcase-replay.mts source.json edit.json output.json
import { dirname } from 'node:path'
import { copyMedia } from '../src/main/recording/mediaStore.ts'
import { readFile, writeFile } from 'node:fs/promises'
import { parseReplay, presentationDuration, verifyResources } from '../src/core/operations.ts'
import { withConversationPacing } from '../website/src/player/conversationPacing.ts'
import { showcasePresentation, type Showcase } from '../website/src/player/showcase.ts'
import { previewWindows } from '../website/src/player/playback.ts'
import { formatTime } from '../website/src/player/format.ts'

const [source, editorial, output] = process.argv.slice(2)
if (!source || !editorial || !output) throw new Error('请指定原始回放、剪辑方案和新文件路径')
const read = async (path: string) => JSON.parse(await readFile(path, 'utf8'))
const bundle = parseReplay(await read(source), { allowExternal: true })
await verifyResources(bundle.resources, (r) => copyMedia(dirname(source), dirname(output), r))
const edit: Showcase & { omitOutput?: number[]; omitToolDetails?: number[] } = await read(editorial)
// Explicitly reviewed command outputs only. Keep commands, statuses, time, file versions and the original archive.
for (const sequence of edit.omitOutput ?? []) {
  const op = bundle.operations[sequence - 1]
  if (
    op?.type !== 'tool.updated' ||
    !op.data.tool.detail.includes('\n') ||
    !op.data.tool.detail.startsWith('/bin/')
  )
    throw new Error('预期是含有命令行输出的工具事件 ' + sequence)
  op.data.tool.detail = op.data.tool.detail.split('\n')[0] + '\n〔展示版省略本机命令输出〕'
}
if (edit.omitOutput?.length) bundle.description += ' 展示版省略部分本机命令输出。'
// A local file path or a provider handle can occur inside an invocation too.
// Redact only the reviewed event, preserving its title, references and status.
for (const sequence of edit.omitToolDetails ?? []) {
  const op = bundle.operations[sequence - 1]
  if (op?.type !== 'tool.updated' || !op.data.tool.detail || edit.omitOutput?.includes(sequence))
    throw new Error('请核对要隐藏详情的工具事件 ' + sequence)
  op.data.tool.detail = '〔展示版省略工具详情〕'
}
if (edit.omitToolDetails?.length) bundle.description += ' 展示版省略部分工具详情。'
bundle.presentation = showcasePresentation(bundle, edit)
const segments = withConversationPacing(bundle.operations, bundle.presentation.segments)
parseReplay(bundle, { allowExternal: true })
await writeFile(output, JSON.stringify(bundle), { flag: 'wx', mode: 0o600 })
console.log(
  bundle.id,
  bundle.operations.length,
  'OP',
  formatTime(bundle.sourceDuration),
  '→',
  formatTime(presentationDuration(segments))
)
for (const shot of previewWindows(segments)) console.log(formatTime(shot.start), shot.label)
