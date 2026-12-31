import { mediaModel, mediaModels } from '@core/mediaModels'
import { MediaError } from '../files'
import type { Channel } from './contracts'

// Pair each model with its gateway, asset registry and credentials. A missing key
// disables that route. Never retry a paid submission against a different gateway.
export const routes = {
  novita: {
    origin: 'https://api.novita.ai',
    tasks: '/v3/bytedance/contents/generations/tasks',
    assets: '/v3/synthetic/bytedance/ark',
  },
  ppio: {
    origin: 'https://api.ppio.com',
    tasks: '/v3/bytedance-cn/metered/contents/generations/tasks',
    assets: '/v3/synthetic-cn/bytedance/ark',
  },
} satisfies Record<Channel, { origin: string; tasks: string; assets: string }>

/** With keys on this computer only the request shapes written here run: Gemini pictures and Seedance videos. */
export const offered = (channel: Channel, kind: 'image' | 'video') =>
  mediaModels.filter((m) => m.kind === kind && m.upstream[channel] && (m.api === 'gemini' || m.api === 'seedance')).map((m) => m.id)
export function upstreamModel(channel: Channel, id: string) {
  const model = mediaModel(id), name = model?.upstream[channel]
  if (!name || !(model.api === 'gemini' || model.api === 'seedance')) throw new MediaError('当前供应商未提供此模型，未提交')
  return name
}
