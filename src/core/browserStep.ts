import type { AgentMessage, BrowserStep } from './agent'

export const browserTitles = {
  open: '打开抖音',
  works: '整理博主作品',
  comments: '采集作品评论',
  research: '博主评论调研',
  download: '下载作品视频',
} satisfies Record<BrowserStep['kind'], string>

// Older Codex turns contain only the tool response. Read them without rewriting
// the original transcript or interpreting arbitrary JSON as a clickable file.
export function browserMessage(message: AgentMessage, cwd: string): AgentMessage | undefined {
  if (message.role !== 'tool') return
  if (message.browserStep) return message
  if (
    message.title !== 'douyin_workspace' ||
    !message.id.includes(':media-call-') ||
    message.state !== 'completed'
  )
    return
  try {
    const { outputPath, note } = JSON.parse(message.text)
    if (typeof outputPath !== 'string' || typeof note !== 'string') return
    const relative = outputPath.replace(/\\/g, '/')
    const match =
      /^(抖音-\d{6,24}|抖音作品清单|评论调研)\/((评论|作品|视频|评论样本)(?: \(\d{1,3}\))?\.(csv|mp4))$/.exec(
        relative
      )
    if (!match) return
    const [, folder, name, label, ext] = match
    const kind =
      label === '作品'
        ? 'works'
        : label === '评论样本'
          ? 'research'
          : label === '视频'
            ? 'download'
            : 'comments'
    if ((kind === 'download') !== (ext === 'mp4')) return
    const path = cwd.replace(/[\\/]$/, '') + '/' + folder + '/' + name
    return {
      ...message,
      title: browserTitles[kind],
      text: note,
      browserStep: { kind, file: { name, path, kind: 'file' } },
    }
  } catch {
    return
  }
}
