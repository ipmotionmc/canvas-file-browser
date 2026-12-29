import { Download } from 'lucide-react'
import workspace from './media/app-ws.webp'
import review from './media/app-review.webp'
import table from './media/app-table.webp'
import cut from './media/app-cut.webp'
import { painting } from './film'
import { useRelease } from '../release'

const Shot = ({ src, alt, w, h }: { src: string; alt: string; w: number; h: number }) =>
  <img className="app-shot" src={src} width={w} height={h} alt={alt} loading="lazy" decoding="async" />

export function Abilities() {
  return (
    <>
      <section className="window" id="abilities">
        <header>
          <h2>左边说话，<br />右边落成文件</h2>
          <p>这就是唐伯虎的主界面，打开的是同一个项目。对话、生成的图片和画布在一个窗口里，说到哪个文件，就能在画布上找到它。</p>
        </header>
        <Shot src={workspace} w={2000} h={1250} alt="唐伯虎主界面：左侧是和 Codex 的对话与两张刚生成的定妆照，右侧画布上铺着成片、剪辑、镜头、美术四个文件夹和分镜表、剧本" />
        <ul>
          <li><h3>文件就在你的硬盘上</h3><p>画布摆的是真实文件夹。图片、Markdown、CSV 都是普通文件，用别的软件照样打开，拷走就能带走。</p></li>
          <li><h3>用你自己的 Agent</h3><p>接本机的 Codex 或 Claude Code。没装 Codex 也可以在客户端里一键安装，登录唐伯虎账号就能用账号额度。</p></li>
          <li><h3>做了什么，看得见</h3><p>任务进行时，新增和改过的文件会在画布上描边。读了什么、改了什么、跑了什么命令，对话里逐步写明。</p></li>
        </ul>
      </section>

      <section className="crafts" aria-label="主要功能">
        <article className="craft wide">
          <Shot src={review} w={1572} h={1790} alt="审阅视频：画面上用红笔圈出两只手之间的位置，下方列着三条带时间点的意见" />
          <div>
            <h2>看片时，<br />直接圈出来</h2>
            <p>按 N 暂停写意见，用红笔圈住画面里的问题。看完一起交给 Agent，每条都带着时间点和当时的截图。</p>
          </div>
        </article>
        <article className="craft">
          <Shot src={table} w={2000} h={1194} alt="分镜表：每行是一个镜头，有镜号、镜名、时长、表演与机位和参考图" />
          <div>
            <h2>分镜，打开就是表</h2>
            <p>CSV 直接显示成多维表格，参考图和视频就在格子里，还有看板、画廊和日历视图。勾选几行，就能变成生图、生视频的草稿。</p>
          </div>
        </article>
        <article className="craft">
          <Shot src={cut} w={2000} h={1185} alt="剪辑台：上方是预览画面，下方时间线上排着十八段镜头" />
          <div>
            <h2>剪片子，不换软件</h2>
            <p>多轨时间线、转场、字幕、调色和混音都有，导出 MP4。也可以说一句「每段掐掉头尾半秒」，让 Agent 在时间线上动手。</p>
          </div>
        </article>
      </section>

      <section className="makes" aria-label="生成能力">
        <h2>图、视频、声音，<br />生成完就在文件夹里</h2>
        <div>
          <dl>
            <div><dt>图片</dt><dd><b>Nano Banana 2</b>最高 4K，最多带 14 张参考图</dd></div>
            <div><dt>视频</dt><dd><b>Seedance 2.0、2.5、2.6</b>单条最长 30 秒，最高 4K，可以用参考图、参考视频或首尾帧</dd></div>
            <div><dt>声音</dt><dd><b>Seed Audio 1.5</b>配乐、音效和人声，单条最长 6 分钟</dd></div>
          </dl>
          <p>用唐伯虎账号的媒体积分，也可以在设置里填自己的 PPIO 或 Novita API Key。时长、清晰度和参考数量以所选模型为准，自己的 Key 能用的模型少一些。</p>
        </div>
      </section>

      <section className="also" aria-label="更多功能">
        <p><b>创作历史</b>默认按项目记录在本机，能回放，也能导出给别人看。</p>
        <p><b>内置浏览器</b>网页在标签页里打开，登录状态会保留。</p>
        <p><b>插件</b>字幕、网页、表格都由插件打开，也可以让 Agent 帮你写一个。</p>
        <p><b>多个 Agent</b>可以在同一个目录里同时工作。</p>
      </section>
    </>
  )
}

export function Closing() {
  const { version } = useRelease('windows', './')
  return (
    <section className="closing">
      <img src={painting} alt="" loading="lazy" />
      <div>
        <h2>选一个文件夹，开始画</h2>
        <a className="cta" href="./download/"><Download size={18} />下载唐伯虎 {version}</a>
      </div>
    </section>
  )
}
