import type { StdioRpc } from './transport'

// Register an optional provider only for our own child process. Don't change ~/.codex.
export function codexArgs(compatibility: boolean) {
  const args = ['app-server', '--listen', 'stdio://']
  if (process.env.CANVAS_CODEX_HTTP === '1') args.push('-c', 'model_provider="canvas_http"')
  if (compatibility || process.env.CANVAS_CODEX_HTTP === '1') args.push('-c',
    'model_providers.canvas_http={name="OpenAI",wire_api="responses",requires_openai_auth=true,supports_websockets=false}')
  return args
}

export async function chatTransport(rpc: Pick<StdioRpc, 'call'>, account?: string) {
  if (process.env.CANVAS_CODEX_HTTP !== undefined || process.env.OPENAI_BASE_URL) return {}
  try {
    const type = account ?? (await rpc.call('account/read', { refreshToken: false }, 5000))?.account?.type
    if (type !== 'chatgpt') return {}
    const { config } = await rpc.call('config/read', { includeLayers: false }, 5000)
    if (config && 'model_provider' in config && config.model_provider == null && !config.openai_base_url)
      return { modelProvider: 'canvas_http' }
  } catch { /* Older CLIs keep their existing provider. */ }
  return {}
}
