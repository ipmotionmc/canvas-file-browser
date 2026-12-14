import { useT } from '../preferences/i18n'
import { ArrowUpRight, Clapperboard, FileSpreadsheet, ImageIcon } from 'lucide-react'

const starts = [
  {
    title: '写一份分镜表',
    detail: '拆解画面、时长和运镜',
    Icon: FileSpreadsheet,
    text: '为清晨的山间湖畔写一份 5 秒短片分镜表，只做分镜。',
  },
  {
    title: '生成一张图',
    detail: '描绘薄雾和晨光中的小船',
    Icon: ImageIcon,
    text: '生成一张横图，清晨山间湖面的橙红色木船，薄雾与金色晨光。',
  },
  {
    title: '从分镜到短片',
    detail: '先画关键帧，再生成 5 秒视频',
    Icon: Clapperboard,
    text: '帮我完成一支 5 秒横版短片，清晨山间湖面一艘橙红色小木船轻轻荡漾。先写分镜表，再出一张关键帧，用它生成视频。',
  },
]

function LakeSketch() {
  return (
    <svg className="lake-sketch" aria-hidden="true" viewBox="0 0 202 106" fill="none">
      <defs>
        <linearGradient id="lake-light" x1=".38" y1="0" x2=".55" y2="1">
          <stop stopColor="#abd9cf" />
          <stop offset=".52" stopColor="#fff1cc" />
          <stop offset=".53" stopColor="#d0e8d7" />
          <stop offset="1" stopColor="#78b4ae" />
        </linearGradient>
        <clipPath id="lake-frame">
          <rect x="44" y="15" width="115" height="76" rx="8" />
        </clipPath>
      </defs>
      <g stroke="#d2e1dd">
        <rect x="39" y="13" width="119" height="80" rx="10" fill="#eff5f3" transform="rotate(-10 99 53)" />
        <rect x="46" y="14" width="119" height="80" rx="10" fill="#f7faf9" transform="rotate(7 105 54)" />
      </g>
      <g transform="rotate(-2 101 53)">
        <rect x="41" y="12" width="121" height="82" rx="11" fill="#fff" stroke="#d6e4df" />
        <g clipPath="url(#lake-frame)">
          <rect x="44" y="15" width="115" height="76" fill="url(#lake-light)" />
          <circle cx="117" cy="40" r="10" fill="#fffcde" />
          <path fill="#aacbc0" d="M42 47L65 35 84 47 94 40 118 53 160 29V56H42Z" />
          <path fill="#639e91" d="M44 39L62 44 66 43 81 49 110 56H44ZM121 56L140 45 146 46 159 38V56Z" />
          <path fill="#28685f" d="M44 33L61 49 75 53 92 56 44 58ZM128 56L147 51 160 43V57Z" />
          <path
            stroke="#fffadd"
            strokeWidth="1.5"
            strokeLinecap="round"
            d="M110 58h14m-11 4h17m-25 4h9m7 0h6m-16 5h10m-42-9h12m-32 12h18m63-12h10"
          />
          <path fill="#427d73" opacity=".6" d="M79 74l31 1-22 3z" />
          <path fill="#a73d20" d="M78 68l32 1-7 5H86Z" />
          <path fill="#f57d39" d="M78 68l15-3 17 4-17 2z" />
          <path stroke="#965134" d="M85 68l15 .5" />
          <path stroke="#2e5f56" strokeLinecap="round" d="M77 29l3 2 3-2m4-4 2 1 2-1" />
        </g>
      </g>
      <path d="M22 31c0 6-2 8-8 8 6 0 8 2 8 8 0-6 2-8 8-8-6 0-8-2-8-8Z" fill="#549886" />
      <path d="M181 56q0 6-6 6 6 0 6 6 0-6 6-6-6 0-6-6" fill="#e4ae59" />
      <circle cx="30" cy="26" r="2" fill="#b8d7ce" />
      <circle cx="174" cy="78" r="2" fill="#b8d7ce" />
    </svg>
  )
}

export function CreativeWelcome({
  available,
  insert,
}: {
  available: boolean
  insert: (text: string) => void
}) {
  const tr = useT()
  return (
    <div className="creative-start">
      <LakeSketch />
      <h3>{tr('今天想创作什么？')}</h3>
      <p>{available ? tr('从一个想法开始，作品会保存在画布上。') : tr('在会话里记下灵感，随时回来继续。')}</p>
      {available && (
        <div className="creative-samples">
          {starts.map(({ title, detail, Icon, text }) => (
            <button key={title} aria-label={tr(title)} onClick={() => insert(tr(text))}>
              <span>
                <Icon />
              </span>
              <div>
                <b>{tr(title)}</b>
                <small>{tr(detail)}</small>
              </div>
              <ArrowUpRight />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
