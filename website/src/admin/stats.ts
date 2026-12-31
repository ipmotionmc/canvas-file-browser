// What GET /admin/stats answers (services/site/stats), and what the page makes of it.
export interface UsageDay { day: string; used: number; new: number; counts: Record<string, number> }
export interface UsageRow { name: string; os: string; version: string; props: Record<string, string>; n: number; value: number }
export interface Kept { of: number; kept: number }
export interface UsageStats {
  days: UsageDay[]
  rows: UsageRow[]
  installs: { os: string; version: string; n: number }[]
  total: Record<string, number>
  known: number; used_7d: number; used_30d: number
  next_day: Kept; day_7: Kept
}

const words: Record<string, string> = {
  app_open: '打开客户端', sign_in: '登录成功', chat_start: '开始对话', generation_start: '开始生成', generation_end: '生成结束',
  update_done: '更新完成', error: '出错', download: '下载安装包',
  codex: 'Codex', claude: 'Claude', image: '图片', video: '视频', audio: '音频', other: '其他',
  agent: 'Agent', generation: '生成', update: '更新', crash: '崩溃', window: '窗口无响应', page: '页面', process: '进程',
  mac: 'macOS', windows: 'Windows', linux: 'Linux',
}
export const word = (value: string) => words[value] ?? value
export const full = (n: number) => n.toLocaleString('zh-CN')
export const percent = ({ of, kept }: Kept) => of ? Math.round(kept / of * 100) + '%' : '—'
export const sum = (rows: { n: number }[]) => rows.reduce((n, row) => n + row.n, 0)

/** Rows added up by what key says of them, most first. */
export function by(rows: UsageRow[], key: (row: UsageRow) => string) {
  const groups = new Map<string, UsageRow[]>()
  for (const row of rows) groups.set(key(row), [...groups.get(key(row)) ?? [], row])
  return [...groups].map(([name, of]) => ({ name, of, n: sum(of) })).sort((a, b) => b.n - a.n)
}

/** How each model did. A job whose start was in an earlier run has no time, so it is left out of the average. */
export function generations(rows: UsageRow[]) {
  return by(rows.filter(row => row.name === 'generation_end'), row => row.props.kind + '\n' + row.props.model).map(({ name, of, n }) => {
    const [kind, model] = name.split('\n'), done = of.filter(row => row.props.result === 'ok'), ok = sum(done)
    const value = done.reduce((total, row) => total + row.value, 0)
    return { kind, model, n, rate: percent({ of: n, kept: ok }), seconds: ok && value ? value / ok : null }
  })
}
export const time = (seconds: number | null) => seconds === null ? '—' : seconds < 90 ? Math.round(seconds) + ' 秒' : (seconds / 60).toFixed(1) + ' 分钟'

/** A round top for an axis of whole things: never so low that a step would be a fraction of one. */
export function axisTop(highest: number) {
  if (highest <= 4) return 4
  const power = 10 ** Math.floor(Math.log10(highest)), step = highest / power
  const top = (step <= 1 ? 1 : step <= 2 ? 2 : step <= 4 ? 4 : step <= 6 ? 6 : step <= 8 ? 8 : 10) * power
  return Math.ceil(top / 4) * 4
}
