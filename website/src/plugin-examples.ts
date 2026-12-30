// What the plugin page shows as code. tests/websiteHome.test.mts checks it against the application, so it runs as written.
export const manifest = `{
  "id": "shot-list",
  "name": "待拍清单",
  "version": "0.1.0",
  "api": 1,
  "description": "随手记下要补拍的镜头",
  "app": { "entry": "ui/index.html" }
}`
export const page = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="bohu.css">
<style>
  main { max-width: 560px; margin: 0 auto; padding: 24px 20px; display: grid; gap: 14px; }
  form { display: flex; gap: 8px; }
  input { flex: 1; min-width: 0; }
</style>
<main>
  <form><input required aria-label="镜头"><button class="primary">加入</button></form>
  <ul></ul>
</main>
<script src="bohu.js"></script>
<script>
  const list = document.querySelector('ul'), form = document.querySelector('form')
  async function read() {
    const found = (await bohu.files.list()).some(f => f.name === 'shots.json')
    if (!found) return { shots: [], revision: null }
    const { text, revision } = await bohu.files.read('shots.json')
    return { shots: JSON.parse(text), revision }
  }
  async function draw() {
    const { shots } = await read()
    list.replaceChildren(...shots.map(name => Object.assign(document.createElement('li'), { textContent: name })))
  }
  form.onsubmit = async event => {
    event.preventDefault()
    const { shots, revision } = await read()
    await bohu.files.write('shots.json', JSON.stringify([...shots, form[0].value]), revision)
    form.reset()
    draw()
  }
  bohu.on('change', draw)   // 手机或后台改了文件
  bohu.ready.then(draw)
</script>`
export const backendManifest = `{
  "id": "shot-list",
  "name": "待拍清单",
  "version": "0.2.0",
  "api": 1,
  "main": "main.mjs",
  "app": { "entry": "ui/index.html", "background": true }
}`
export const backend = `import fs from 'node:fs/promises'

export default {
  // 可选。进程启动时执行一次。
  async start({ files, emit, signal }) {
    const timer = setInterval(() => emit('tick', Date.now()), 60_000)
    signal.addEventListener('abort', () => clearInterval(timer))
    console.log('后台已就绪')   // 会出现在活动记录里
  },
  // 页面里：await bohu.backend.call('count')
  methods: {
    async count(params, { files }) {
      const names = await fs.readdir(files)
      return names.length
    },
  },
}`
export const look = `// 文字跟随界面语言
button.textContent = bohu.t({ 'zh-CN': '保存', 'zh-TW': '儲存', en: 'Save' })

// CSS 变量会自动更新。只有自己画的内容需要重画。
bohu.on('look', ({ theme, locale, skin, motion, tokens }) => {
  drawChart(tokens.accent, tokens.text)
})`
