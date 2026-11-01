import type { IconName } from './icons'
export const CASES: { id: string; name: string; subtitle: string; file: string; icon: IconName; number: string; real?: boolean }[] = [
  { id: 'breakup-drama-1', name: '真实 · 一分钟短剧', subtitle: 'CSV 分镜 · AI 人物与视频', file: 'breakup-real.canvas-replay.json', icon: 'film', number: '60s', real: true },
  { id:'recording-0078a989-89a9-463b-b4af-d9ae8d4b15b8', name:'真实 · 截图成片', subtitle:'本机 Codex · Remotion 视频', file:'remotion-real.canvas-replay.json', icon:'film', number:'LIVE', real:true },
  { id: 'canvas-demo-1', name: '宣传片创作', subtitle: '脚本、分镜与版本迭代', file: 'demo.canvas-replay.json', icon: 'film', number: '01' },
  { id: 'photo-demo-1', name: '摄影选片', subtitle: '照片、选片表与精选目录', file: 'photography.canvas-replay.json', icon: 'image', number: '02' },
  { id: 'code-demo-1', name: '代码交付', subtitle: '网页源码与样式修改', file: 'code.canvas-replay.json', icon: 'code', number: '03' },
]
