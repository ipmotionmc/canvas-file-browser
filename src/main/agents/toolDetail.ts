// Only for the UI/history copy. The model still receives the complete MCP response.
// Some MCP adapters put another serialized result inside a text block.
export function toolDetail(result: unknown): string {
  const media = { audio: 0, image: 0 }
  const parts: string[] = []
  function inspect(value: unknown, depth: number) {
    if (depth > 4 || !value || typeof value !== 'object') return false
    const content = (value as { content?: unknown }).content
    if (!Array.isArray(content)) return false
    for (const item of content) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'audio') media.audio++
      else if (item.type === 'image') media.image++
      else if (item.type === 'text' && typeof item.text === 'string') {
        const text = item.text.trim()
        if (text.startsWith('{') && text.includes('"content"')) {
          try {
            if (inspect(JSON.parse(text), depth + 1)) continue
          } catch {
            /* Plain tool output. */
          }
        }
        parts.push(text.slice(0, 8000))
      }
    }
    return true
  }
  inspect(result, 0)
  if (!media.audio && !media.image) return JSON.stringify(result ?? '')
  const summary = [media.image && media.image + ' 张画面', media.audio && media.audio + ' 段音频']
    .filter(Boolean)
    .join('、')
  return ['工具返回 ' + summary, ...parts].join('\n').slice(0, 10000)
}
