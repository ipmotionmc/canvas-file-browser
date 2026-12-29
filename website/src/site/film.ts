// The files of one recorded project, 《罗弗敦的渔夫》, as the home page lays them out.
// The text is taken, shortened to fit in places, from the project's own files and conversation, which are public in its replay
// (film-lofoten.canvas-replay.json on the site). The stills and clips are frames of its generated shots.
import glove from './media/art-glove.webp'
import pair from './media/art-pair.webp'
import harbour from './media/art-harbour.webp'
import s01 from './media/shot-01.webp'
import s02 from './media/shot-02.webp'
import s02b from './media/shot-02b.webp'
import s03 from './media/shot-03.webp'
import s04 from './media/shot-04.webp'
import s05 from './media/shot-05.webp'
import s06c from './media/shot-06c.webp'
import s07c from './media/shot-07c.webp'
import s08c from './media/shot-08c.webp'
import s09c from './media/shot-09c.webp'
import s10 from './media/shot-10.webp'
import s11 from './media/shot-11.webp'
import s12 from './media/shot-12.webp'
import s13 from './media/shot-13.webp'
import end from './media/film-end.webp'
import clip06 from './media/clip-06c.mp4'
import clip12 from './media/clip-12.mp4'
import clipEnd from './media/clip-end.mp4'

export const FILM = '罗弗敦的渔夫'
export const FILM_COVER = 'film-lofoten'

export const art = [
  { name: '01-手套.jpg', src: glove, x: 40, y: 150, w: 600 },
  { name: '02-父子.jpg', src: pair, x: 680, y: 44, w: 460 },
  { name: '03-归港.jpg', src: harbour, x: 680, y: 356, w: 460 },
]

export const script: [speaker: string, line: string][] = [
  ['', '白胡子老人握住缆绳，目光落在画外。几只海鸟飞过。'],
  ['老人', '我就出生在这儿。小时候，我爸就带我出海了。'],
  ['', '指节沿着粗绳慢慢抚过去。船身贴着结霜的栈桥轻轻起伏。'],
  ['老人', '有些早晨，大海给了我们一切。另一些日子，它带走了朋友。'],
  ['', '他侧过身，看着对岸的灯。让弦乐和海鸟把停顿填满。'],
  ['老人', '可每天天一亮，我还是会回来。'],
]

export const table = [
  ['01', '出生地', '12', '蓝调晨光。老人扶缆绳望渔港，三秒半切渔笼锈链与湿绿网'],
  ['02', '养我的海', '6', '老人裸手慢慢捻过粗缆，切到系在结霜栈桥边的木渔船'],
  ['02B', '黎明', '11', '老人立在红色木屋和金色倒影前，安静回忆，六秒处停顿'],
  ['03', '抓紧绳索', '8', '低机位跟着船身颠簸，两名渔民在风浪中合力收紧湿渔网'],
  ['04', '鱼干', '7', '安静长焦从前景鳕鱼架移焦到身穿北欧花纹毛衣的老渔民'],
  ['05', '好鱼', '8', '晴日木码头。年轻人举起一条鳕鱼给两个孩子看'],
  ['06', '五年前', '7', '暴风中一艘渔船俯冲过浪谷，三秒后切父子拉网'],
  ['07', '爸小心', '11', '儿子最先看见浪墙，父亲喊别松手'],
  ['08', '差一点', '7', '父亲在船上，儿子在水里，向彼此伸手始终没有碰到'],
]

export const shots: { name: string; src: string; clip?: string }[] = [
  { name: '01.mp4', src: s01 }, { name: '02.mp4', src: s02 }, { name: '02B.mp4', src: s02b }, { name: '03.mp4', src: s03 },
  { name: '04.mp4', src: s04 }, { name: '05.mp4', src: s05 }, { name: '06C.mp4', src: s06c, clip: clip06 },
  { name: '07C.mp4', src: s07c }, { name: '08C.mp4', src: s08c }, { name: '09C.mp4', src: s09c }, { name: '10.mp4', src: s10 },
  { name: '11.mp4', src: s11 }, { name: '12.mp4', src: s12, clip: clip12 }, { name: '13.mp4', src: s13 },
]
export const film = { name: FILM + '.mp4', src: end, clip: clipEnd }
export { default as painting } from './media/painting.webp'

export interface Rect { x: number; y: number; w: number; h: number }
/** Where each folder and file sits on the canvas, left to right as the work went. */
export const place = {
  script: { x: 0, y: 40, w: 440, h: 640 },
  art: { x: 540, y: 40, w: 1180, h: 660 },
  table: { x: 1820, y: 110, w: 960, h: 540 },
  shots: { x: 2880, y: -60, w: 2176, h: 860 },
  film: { x: 5176, y: 30, w: 1080, h: 690 },
} satisfies Record<string, Rect>

export interface Step {
  id: string
  /** Which conversation turn the words come from. */
  turn: string
  quote: string
  title: string
  text: string
  /** What the camera frames; `to` pans there while the words stay. */
  view: Rect
  to?: Rect
  phone?: Rect
  phoneTo?: Rect
  folder: string
}
export const steps: Step[] = [
  {
    id: 'script', turn: '第 1 轮对话', quote: '先从手开始。',
    title: '说一句，先有剧本和第一张画',
    text: '你说故事，Agent 写出《剧本.md》，画出那双橙色手套。它们是文件夹里的普通文件，也是画布上的第一批东西。',
    view: { x: -20, y: 0, w: 1230, h: 720 }, phone: { x: 540, y: 120, w: 680, h: 440 }, folder: '剧本.md',
  },
  {
    id: 'art', turn: '第 2 轮对话', quote: '两人侧过脸，交换一个很短的笑，手还抓着绿网。',
    title: '把人物定下来',
    text: '父亲和儿子各有了一张定妆照。后面的镜头拿它们作参考，统一人物。',
    view: { x: 1180, y: 40, w: 540, h: 660 }, phone: { x: 1190, y: 60, w: 520, h: 330 }, folder: '美术',
  },
  {
    id: 'table', turn: '第 4 轮对话', quote: '分镜.csv 是我的拍摄单。',
    title: '分镜写在一张表里',
    text: '镜号、时长、机位、参考图，都在一份 CSV 里。你改几个字，Agent 照着新的拍，用的始终是同一个文件。',
    view: { x: 1800, y: 80, w: 1000, h: 600 }, phone: { x: 1810, y: 100, w: 640, h: 440 }, folder: '分镜.csv',
  },
  {
    id: 'shots', turn: '第 6 轮对话', quote: '02 船要随着水轻轻碰岸，02B 留够他转身看港口的时间。',
    title: '镜头成批排队，在后台拍',
    text: '一次交代六条，拍好一条，「镜头」文件夹里就多一条。中途关掉应用，下次打开会接着拍完。',
    view: { x: 2856, y: -110, w: 1360, h: 930 }, to: { x: 3720, y: -110, w: 1360, h: 930 },
    phone: { x: 2866, y: -110, w: 900, h: 930 }, phoneTo: { x: 4170, y: -110, w: 900, h: 930 }, folder: '镜头',
  },
  {
    id: 'film', turn: '第 8 轮对话', quote: '08C 最后父亲的胳膊还停在空中，我给他多留了九帧。',
    title: '2 分 05.5 秒，成片',
    text: '你定剪辑单，Agent 在本机合成、加字幕、逐项检查。画面都是这个项目里生成的，混音取自原片。',
    view: { x: 5150, y: -20, w: 1130, h: 770 }, phone: { x: 5180, y: 50, w: 1072, h: 660 }, folder: '成片',
  },
]
