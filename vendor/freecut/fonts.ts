/** Takes the place of the editor's list of web fonts. The page is not online, so it offers what this computer has. */
export interface FontCatalogEntry { value: string; label: string; family: string; weights: readonly number[] }
const names: [string, string][] = [
  ['PingFang SC', '苹方'], ['Songti SC', '宋体'], ['Kaiti SC', '楷体'], ['Heiti SC', '黑体'], ['STFangsong', '仿宋'], ['Yuanti SC', '圆体'], ['Lantinghei SC', '兰亭黑'], ['Xingkai SC', '行楷'], ['Libian SC', '隶变'], ['Weibei SC', '魏碑'], ['Baoli SC', '报隶'], ['Hannotate SC', '手札体'], ['HanziPen SC', '翩翩体'], ['Wawati SC', '娃娃体'], ['Yuppy SC', '雅痞'],
  ['Microsoft YaHei', '微软雅黑'], ['SimHei', '中易黑体'], ['SimSun', '中易宋体'], ['KaiTi', '中易楷体'], ['FangSong', '中易仿宋'], ['DengXian', '等线'], ['YouYuan', '幼圆'], ['STXingkai', '华文行楷'], ['STZhongsong', '华文中宋'],
  ['Source Han Sans SC', '思源黑体'], ['Source Han Serif SC', '思源宋体'], ['Noto Sans CJK SC', 'Noto 黑体'], ['Noto Serif CJK SC', 'Noto 宋体'], ['Alibaba PuHuiTi 3.0', '阿里巴巴普惠体'], ['LXGW WenKai', '霞鹜文楷'], ['Smiley Sans Oblique', '得意黑'],
  ['Hiragino Sans', 'Hiragino Sans'], ['Helvetica Neue', 'Helvetica Neue'], ['Arial', 'Arial'], ['Avenir Next', 'Avenir Next'], ['Futura', 'Futura'], ['Segoe UI', 'Segoe UI'], ['Impact', 'Impact'], ['Georgia', 'Georgia'], ['Times New Roman', 'Times New Roman'], ['Didot', 'Didot'], ['Menlo', 'Menlo'], ['Consolas', 'Consolas'], ['Courier New', 'Courier New'], ['Brush Script MT', 'Brush Script MT'],
]
const platform = typeof navigator === 'undefined' ? '' : navigator.platform
export const DEFAULT_TEXT_FONT_FAMILY = /Mac|iP/.test(platform) ? 'PingFang SC' : /Win/.test(platform) ? 'Microsoft YaHei' : 'Noto Sans CJK SC'
/** A missing font is drawn with the next one, so its text has the same width. */
function installed() {
  const context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!context) return names
  const width = (font: string) => { context.font = '64px ' + font; return context.measureText('永字八法 Rag 0123').width }
  const plain = { monospace: width('monospace'), serif: width('serif') }
  return names.filter(([family]) => family === DEFAULT_TEXT_FONT_FAMILY || (['monospace', 'serif'] as const).some((g) => width(`"${family}", ${g}`) !== plain[g]))
}
export const FONT_CATALOG: readonly FontCatalogEntry[] = installed().map(([family, label]) => ({ value: family, label, family, weights: [400, 500, 600, 700] }))
