/** The files of the sample project, and the conversation that goes with them. Frames and words come from the film
 * 《罗弗敦的渔夫》, whose making is public on the website. */
type Text = readonly [zh: string, en: string, tw: string]
export type SampleLocale = import('./preferences').Locale
const at = { 'zh-CN': 0, en: 1, 'zh-TW': 2 } as const

export const SAMPLE_NAME: Text = ['唐伯虎示例', 'Bohu sample', '唐伯虎範例']
const NAMES = {
  script: ['剧本.md', 'Script.md', '劇本.md'], table: ['分镜.csv', 'Storyboard.csv', '分鏡.csv'],
  art: ['美术', 'Art', '美術'], shots: ['镜头', 'Shots', '鏡頭'], film: ['成片', 'Film', '成片'],
  glove: ['手套.webp', 'Gloves.webp', '手套.webp'], pair: ['父子.webp', 'Father and son.webp', '父子.webp'], harbour: ['归港.webp', 'Harbour.webp', '歸港.webp'],
  end: ['罗弗敦的渔夫 片尾.mp4', 'The Fisherman of Lofoten, ending.mp4', '羅弗敦的漁夫 片尾.mp4'],
} satisfies Record<string, Text>

const SCRIPT: Text = [`# 罗弗敦的渔夫

白胡子老人握住缆绳，目光落在画外。几只海鸟飞过。

**老人**：我就出生在这儿。小时候，我爸就带我出海了。

指节沿着粗绳慢慢抚过去。船身贴着结霜的栈桥轻轻起伏。

**老人**：有些早晨，大海给了我们一切。另一些日子，它带走了朋友。

他侧过身，看着对岸的灯。让弦乐和海鸟把停顿填满。

**老人**：可每天天一亮，我还是会回来。
`, `# The Fisherman of Lofoten

An old man with a white beard holds a mooring rope and looks past us. A few gulls go by.

**Old man**: I was born right here. My father took me out to sea when I was a boy.

His knuckles run slowly along the rope. The boat rises and falls against the frosted pier.

**Old man**: Some mornings the sea gave us everything. On other days it took our friends.

He turns and looks at the lights across the water. Strings and gulls fill the pause.

**Old man**: But every day, at first light, I come back.
`, `# 羅弗敦的漁夫

白鬍子老人握住纜繩，目光落在畫外。幾隻海鳥飛過。

**老人**：我就出生在這兒。小時候，我爸就帶我出海了。

指節沿著粗繩慢慢撫過去。船身貼著結霜的棧橋輕輕起伏。

**老人**：有些早晨，大海給了我們一切。另一些日子，它帶走了朋友。

他側過身，看著對岸的燈。讓弦樂和海鳥把停頓填滿。

**老人**：可每天天一亮，我還是會回來。
`]
const HEAD: Text = ['镜号,画面,参考图,时长,状态', 'Shot,Picture,Reference,Seconds,Status', '鏡號,畫面,參考圖,時長,狀態']
const DONE: Text = ['已完成', 'Done', '已完成']
const SHOTS: [number: string, seconds: number, picture: Text][] = [
  ['01', 12, ['蓝调晨光。老人扶着缆绳望向渔港', 'Blue morning light. The old man holds the rope and looks at the harbour', '藍調晨光。老人扶著纜繩望向漁港']],
  ['02', 6, ['系在结霜栈桥边的木渔船', 'A wooden fishing boat tied to the frosted pier', '繫在結霜棧橋邊的木漁船']],
  ['03', 8, ['两名渔民在风浪中合力收紧湿渔网', 'Two fishermen haul in a wet net in rough sea', '兩名漁民在風浪中合力收緊濕漁網']],
  ['04', 7, ['从前景的鳕鱼架移焦到老渔民', 'Focus moves from the drying cod to the old fisherman', '從前景的鱈魚架移焦到老漁民']],
  ['05', 8, ['晴日木码头，年轻人举起一条鳕鱼给孩子看', 'A sunny pier. A young man shows the children a cod', '晴日木碼頭，年輕人舉起一條鱈魚給孩子看']],
  ['06', 3, ['暴风中一艘渔船冲过浪谷', 'A fishing boat drives through a trough in the storm', '暴風中一艘漁船衝過浪谷']],
  ['07', 11, ['浪墙压过来', 'A wall of water closes in', '浪牆壓過來']],
  ['08', 7, ['父亲在船上，儿子在水里，向彼此伸手', 'The father on board, the son in the water, reaching for each other', '父親在船上，兒子在水裡，向彼此伸手']],
  ['10', 7, ['老人独自站在黎明的港口', 'The old man alone in the harbour at dawn', '老人獨自站在黎明的港口']],
  ['12', 6, ['小船驶回平静的海湾', 'The small boat returns to a calm bay', '小船駛回平靜的海灣']],
  ['13', 8, ['极光照亮港口', 'Northern lights over the harbour', '極光照亮港口']],
]
const CLIPS = new Set(['06', '12'])

/** A conversation as it would have gone. `use` is a step of the agent. */
const TALK: { user?: Text; say?: Text; use?: [title: Text, text: Text] }[] = [
  { user: ['把老渔夫和儿子的故事拍成一支短片，先从手开始。', 'Turn the story of the old fisherman and his son into a short film. Start with the hands.', '把老漁夫和兒子的故事拍成一支短片，先從手開始。'] },
  { use: [['写入 {script}', 'Write {script}', '寫入 {script}'], ['{script}', '{script}', '{script}']] },
  { say: ['剧本写好了，存在《{script}》。开场是一双握着缆绳的手，那双橙色手套会贯穿全片：\n\n![{glove}]({art}/{glove})', 'The script is in {script}. It opens on hands holding a rope, and the orange gloves run through the whole film:\n\n![{glove}]({art}/{glove})', '劇本寫好了，存在《{script}》。開場是一雙握著纜繩的手，那雙橙色手套會貫穿全片：\n\n![{glove}]({art}/{glove})'] },
  { user: ['两人侧过脸，交换一个很短的笑，手还抓着绿网。', 'They turn and share a short smile, their hands still on the green net.', '兩人側過臉，交換一個很短的笑，手還抓著綠網。'] },
  { say: ['父亲和儿子的样子定下来了，后面的镜头都照这张来，人物不会变：\n\n![{pair}]({art}/{pair})', 'This is how the father and son look. Every shot follows this picture, so they stay the same people:\n\n![{pair}]({art}/{pair})', '父親和兒子的樣子定下來了，後面的鏡頭都照這張來，人物不會變：\n\n![{pair}]({art}/{pair})'] },
  { user: ['拆成分镜，照着拍，最后剪成片。', 'Break it into shots, film them, and cut the film.', '拆成分鏡，照著拍，最後剪成片。'] },
  { use: [['写入 {table}', 'Write {table}', '寫入 {table}'], ['{table}', '{table}', '{table}']] },
  { use: [['合成 {end}', 'Assemble {end}', '合成 {end}'], ['{film}/{end}', '{film}/{end}', '{film}/{end}']] },
  { say: ['拍好了。镜头都在「{shots}」里，片尾在「{film}」里。想改哪个镜头，改《{table}》里的那一行，再告诉我就行。\n\n---\n\n*这是一段随软件附带的示例对话，没有调用模型，也没有花费 Token。文件都是真的，可以随便改。*', 'Done. The shots are in {shots} and the ending is in {film}. To change a shot, edit its row in {table} and tell me.\n\n---\n\n*This sample conversation comes with the app. No model was used and it cost no tokens. The files are real, so change them as you like.*', '拍好了。鏡頭都在「{shots}」裡，片尾在「{film}」裡。想改哪個鏡頭，改《{table}》裡的那一行，再告訴我就行。\n\n---\n\n*這是一段隨軟體附帶的範例對話，沒有呼叫模型，也沒有花費 Token。檔案都是真的，可以隨便改。*'] },
]

/** Everything the sample folder holds: `media` names a file that comes with the application. */
export function sampleFiles(locale: SampleLocale, now: number, uuid: () => string) {
  const i = at[locale], names = Object.fromEntries(Object.entries(NAMES).map(([key, text]) => [key, text[i]])) as Record<keyof typeof NAMES, string>
  const fill = (text: Text) => text[i].replace(/\{(\w+)\}/g, (_, key: keyof typeof NAMES) => names[key])
  // A link in Markdown ends at a space.
  const say = (text: Text) => fill(text).replace(/\]\(([^)]+)\)/g, (_, path: string) => '](' + encodeURI(path) + ')')
  const picture = (shot: string) => names.shots + '/' + shot + (CLIPS.has(shot) ? '.mp4' : '.webp')
  const quote = (cell: string) => /[",\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell
  const media = [
    ['art/01.webp', names.art + '/' + names.glove], ['art/02.webp', names.art + '/' + names.pair], ['art/03.webp', names.art + '/' + names.harbour],
    ...SHOTS.map(([shot]) => ['shots/' + shot + (CLIPS.has(shot) ? '.mp4' : '.webp'), picture(shot)]),
    ['film/end.mp4', names.film + '/' + names.end],
  ].map(([from, path]) => ({ from, path }))
  const text = [
    { path: names.script, text: SCRIPT[i] },
    { path: names.table, text: [HEAD[i], ...SHOTS.map(([shot, seconds, words]) => [shot, words[i], picture(shot), String(seconds), DONE[i]].map(quote).join(','))].join('\n') + '\n' },
  ]
  let clock = now - TALK.length * 60_000
  const id = uuid()
  const messages = TALK.map(({ user, say: words, use }) => ({
    id: uuid(), at: clock += 60_000,
    ...(use ? { role: 'tool', title: fill(use[0]), text: fill(use[1]), state: 'completed' } : { role: user ? 'user' : 'assistant', text: say((user ?? words)!) }),
  }))
  const session = {
    version: 1, id, cwd: '.', provider: 'codex', titleSource: 'user', title: ['示例对话 · 罗弗敦的渔夫', 'Sample · The Fisherman of Lofoten', '範例對話 · 羅弗敦的漁夫'][i],
    createdAt: now - TALK.length * 60_000, updatedAt: now, activity: '任务已完成', status: 'completed', messages,
    changes: [names.script, names.table, names.film + '/' + names.end].map(path => ({ name: path.split('/').at(-1)!, path, kind: 'added' })),
  }
  return { media, text, session }
}
