export interface ReplayCase {
  id: string
  name: string
  category: string
  description: string
  file: string
  cover: 'lighthouse' | 'drama' | 'remotion' | 'coast' | 'meadow' | 'code' | `film-${string}`
  real: boolean
  duration: string
  film?: boolean
  filmFile?: string
  chapterImages?: Record<string, string>
  turns?: number
  edition?: { of: string; label: string }
}

// Only the explicit showcase build includes reviewed, local recordings.
declare const __SHOWCASE_CASES__: ReplayCase[] | undefined
declare const __SHARE_ONLY__: boolean | undefined
export const shareOnly = typeof __SHARE_ONLY__ !== 'undefined' && __SHARE_ONLY__

// Static poster metadata keeps the gallery independent of the large replay bundles.
// The fixture test checks durations against the actual presentation timeline.
const examples: ReplayCase[] = [
  {
    id: 'recording-46a82084-0a84-4742-9eef-8aaafa575c77',
    name: '灯塔以北',
    category: 'Agent 动画创作',
    description:
      '从现有动画脚本出发，和 Codex 一起打磨四个镜头。回看两轮对话，点开分镜和关键帧，看小船如何用桅灯回应灯塔。',
    file: 'lighthouse.canvas-replay.json',
    cover: 'lighthouse',
    real: true,
    duration: '01:31',
    film: true,
  },
  {
    id: 'breakup-drama-1',
    name: '你只会画饼',
    category: 'AI 短剧',
    description: '一个雨夜，一场分手。跟着 Codex 从剧本和分镜出发，设计角色、生成镜头，剪出一分钟短剧。',
    file: 'breakup-real.canvas-replay.json',
    cover: 'drama',
    real: true,
    duration: '03:39',
    film: true,
  },
  {
    id: 'recording-0078a989-89a9-463b-b4af-d9ae8d4b15b8',
    name: '三张截图，一支短片',
    category: '产品视频',
    description: '把三张产品截图交给 Codex，看它编写 Remotion 动画、调整节奏，渲染出 20 秒产品短片。',
    file: 'remotion-real.canvas-replay.json',
    cover: 'remotion',
    real: true,
    duration: '01:15',
    film: true,
  },
  {
    id: 'canvas-demo-1',
    name: '海岸宣传片分镜',
    category: '分镜策划',
    description: '从两张风景照开始，写出 30 秒宣传片的脚本和分镜。打开同一份表格，对照修改前后的画面安排。',
    file: 'demo.canvas-replay.json',
    cover: 'coast',
    real: false,
    duration: '00:38',
  },
  {
    id: 'photo-demo-1',
    name: '山海之间的选片集',
    category: '摄影选片',
    description: '把海岸与山谷的照片放进选片表，逐张评分、添加标签，再把入选的照片整理到一起。',
    file: 'photography.canvas-replay.json',
    cover: 'meadow',
    real: false,
    duration: '00:28',
  },
  {
    id: 'code-demo-1',
    name: '摄影作品集网站',
    category: '网页开发',
    description: '用两张照片搭建一个摄影作品集。从页面结构到配色调整，逐版查看 HTML 和 CSS 源码。',
    file: 'code.canvas-replay.json',
    cover: 'code',
    real: false,
    duration: '00:29',
  },
]

const curated = typeof __SHOWCASE_CASES__ === 'undefined' ? [] : __SHOWCASE_CASES__
export const CASES: ReplayCase[] = shareOnly ? curated : [...curated, ...examples]
