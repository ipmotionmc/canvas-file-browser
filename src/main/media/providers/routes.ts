import type { Channel } from './contracts'

// Pair each model with its gateway, asset registry and credentials. A missing key
// disables that route. Never retry a paid submission against a different gateway.
export const routes = {
  novita: {
    origin: 'https://api.novita.ai',
    tasks: '/v3/bytedance/contents/generations/tasks',
    assets: '/v3/synthetic/bytedance/ark',
    videoModel: 'seedance-2.0',
  },
  ppio: {
    origin: 'https://api.ppio.com',
    tasks: '/v3/bytedance-cn/metered/contents/generations/tasks',
    assets: '/v3/synthetic-cn/bytedance/ark',
    videoModel: 'doubao-seedance-2-0-260128',
  },
} satisfies Record<Channel, { origin: string; tasks: string; assets: string; videoModel: string }>
