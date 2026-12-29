import { useT } from '../preferences/i18n'
import { useRef, useState } from 'react'
import {
  BookOpen,
  Scissors,
  ScanEye,
  ArrowLeft,
  ArrowRight,
  ChartNoAxesColumn,
  Check,
  Clapperboard,
  Film,
  Video,
  Copy,
  RectangleHorizontal,
  RectangleVertical,
  Square,
  Download,
  Layers3,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  TextSearch,
  ListVideo,
  Telescope,
  Upload,
  WandSparkles,
  X,
} from 'lucide-react'
import { applicationSkills, personalSkills, personalSkillsKey } from './skillCatalog'
import { skillPrompt, cutPrompt, cutRatios, type CutRatio, type Skill } from '@core/skills'
import { defaultWorkLimit, maxWorks, shareAddress, targetPage } from '@core/douyin'
import { maxSkillBytes, readSkillDocument, writeSkillDocument } from '@core/skillDocument'
import { isCsv } from '@core/csvTable'
import { referenceEntries } from '../agent/actions'
import { desktop, native } from '../sources/runtime'
import { draftKey, useAgent } from '../agent/store'
import { useUi, workspaceReference } from '../ui/store'
import { leaveLists } from '../mobile/pages'
import './skills.css'

const icons: Record<string, typeof Download> = {
  comments: MessageSquareText,
  research: Telescope,
  plan: ListVideo,
  cut: Film,
  production: Video,
  'creative-memory': BookOpen,
  'film-review': ScanEye,
  'revise-shot': Scissors,
  works: Layers3,
  download: Download,
  insight: ChartNoAxesColumn,
  story: Clapperboard,
  review: TextSearch,
}
export function SkillCenter({ close }: { close: () => void }) {
  const tr = useT()
  const picker = useRef<HTMLInputElement>(null)
  const [skills, setSkills] = useState(personalSkills)
  const [query, search] = useState('')
  const [group, filter] = useState('全部')
  const [active, select] = useState<Skill>()
  const [draft, edit] = useState<Skill>()
  const [target, change] = useState('')
  const [works, setWorks] = useState(String(defaultWorkLimit))
  const [limit, amount] = useState('100')
  const [error, fail] = useState('')
  const [deleting, confirm] = useState(false)
  const root = useUi((s) => s.root)
  const [includeSelection, setIncludeSelection] = useState(true)
  const current = useUi(workspaceReference)
  const multiple = useUi((s) =>
    !s.preview && s.browser !== 'visible' && s.mode === 'canvas' ? s.multiSelection : null
  )
  const attached = useAgent((s) => s.drafts[draftKey(s)]?.skill)
  const [ratio, setRatio] = useState<CutRatio>()
  const [checkOnly, setCheckOnly] = useState(false)
  const cutting = active?.id === 'cut'
  const tableSkill = cutting || active?.id === 'plan' || active?.id === 'insight'
  const attachable = desktop && (active?.attach || active?.group === '我的')
  const selection =
    attachable && multiple?.length
      ? multiple
      : desktop && current && (attachable || (tableSkill && current.kind === 'file' && isCsv(current.name)))
        ? [current]
        : []
  const selectedNames = selection.map((file) => file.name).join('、')
  const list = [...skills, ...applicationSkills].filter(
    (s) =>
      (!s.capture || native || !desktop) &&
      (group === '全部' || s.group === group) &&
      [s.title, s.summary, tr(s.title), tr(s.summary), s.output ?? ''].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  )
  const Mark = icons[active?.id ?? ''] ?? WandSparkles
  function back() {
    fail('')
    confirm(false)
    edit(undefined)
    select(undefined)
    change('')
    setIncludeSelection(true)
    setRatio(undefined)
    setCheckOnly(false)
  }
  async function importSkill(file: File) {
    fail('')
    try {
      if (file.size > maxSkillBytes) throw Error('技能文件超过 96 KB')
      const imported = readSkillDocument(await file.text(), crypto.randomUUID())
      edit(imported)
    } catch (error) {
      fail(error instanceof Error ? error.message : '技能文件读取失败')
    }
  }
  function exportSkill(skill: Skill) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([writeSkillDocument(skill)], { type: 'text/markdown;charset=utf-8' }))
    link.download = 'SKILL.md'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  function persist(next: Skill[]) {
    try {
      localStorage.setItem(personalSkillsKey, JSON.stringify(next))
      setSkills(next)
      back()
      filter('我的')
      search('')
    } catch {
      fail('无法保存，请检查本机存储空间')
    }
  }
  function run(skill: Skill, mode: 'capture' | 'attach' | 'insert') {
    const url = shareAddress(target)
    const n = Number(limit)
    const workLimit = Number(works)
    if (skill.capture === 'research') {
      if (!Number.isInteger(workLimit) || workLimit < 1 || workLimit > maxWorks)
        return fail('作品数需为 1 至 ' + maxWorks + ' 之间的整数')
      if (url && targetPage(url)?.kind === 'video')
        return fail('这是单条作品，请粘贴博主主页，或使用「采集作品评论」')
    }
    if (skill.capture && target.trim() && !url) return fail('请粘贴包含抖音链接的分享文本')
    if (skill.capture && skill.capture !== 'download' && (!Number.isInteger(n) || n < 1 || n > 500))
      return fail('条数需为 1 至 500 之间的整数')
    if (skill.capture && mode === 'capture') {
      if (!root) return fail('请先新建或打开项目')
      if (!url && useUi.getState().browser === 'closed') return fail('请提供链接，或先打开抖音登录并选择作品')
      void window.desktop.browser
        .run({
          kind: skill.capture,
          url,
          workLimit: skill.capture === 'research' ? workLimit : undefined,
          limit: skill.capture === 'download' ? undefined : n,
        })
        .catch((e) => fail(e.message))
      return
    }
    const agent = useAgent.getState()
    const text = cutting ? cutPrompt(ratio, checkOnly) : skillPrompt(skill, url ?? '', n, workLimit)
    const attach = mode === 'attach'
    const withFiles = selection.length > 0 && includeSelection
    if (withFiles && !referenceEntries(selection, attach ? undefined : text)) return
    if (attach) {
      agent.setSkill({ title: skill.title, instructions: text })
    } else if (desktop && !withFiles) {
      const previous = agent.drafts[draftKey(agent)]?.text
      if (!previous?.endsWith(text)) agent.draft([previous, text].filter(Boolean).join('\n\n'))
    } else if (!desktop) window.dispatchEvent(new CustomEvent('app:apply-skill', { detail: text }))
    leaveLists()
    agent.setView(window.innerWidth <= 690 ? 'conversation' : 'split')
    close()
    requestAnimationFrame(() => document.getElementById('agent-prompt')?.focus())
  }
  return (
    <section className="skill-page" aria-label={tr('技能中心')}>
      <header>
        <button className="skill-back" onClick={active || draft ? back : close}>
          <ArrowLeft />
          {active || draft ? tr('全部技能') : tr('返回工作区')}
        </button>
        <span>{tr('技能中心')}</span>
        <button aria-label={tr('关闭技能中心')} onClick={close}>
          <X />
        </button>
      </header>
      <main>
        {error && !active && !draft && <p role="alert">{error}</p>}
        {draft ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!draft.title.trim() || !draft.instructions.trim()) return fail(tr('请填写名称和技能说明'))
              persist([
                {
                  ...draft,
                  title: draft.title.trim(),
                  summary: draft.summary || draft.instructions.slice(0, 80),
                },
                ...skills.filter((s) => s.id !== draft.id),
              ])
            }}
          >
            <h1>{skills.some((s) => s.id === draft.id) ? tr('编辑技能') : tr('新建技能')}</h1>
            {draft.slug && !skills.some((s) => s.id === draft.id) ? (
              <p>导入预览 · 只保存名称、简介和正文，不安装脚本或附件。请核对说明后另存为个人技能。</p>
            ) : (
              <p>保存在本机，所有项目和会话均可使用。使用时先填入对话草稿。</p>
            )}
            <label>
              {tr('名称')}<input
                required
                maxLength={64}
                value={draft.title}
                onChange={(e) => edit({ ...draft, title: e.target.value })}
                placeholder={tr('例如，短视频选题分析')}
              />
            </label>
            <label>
              {tr('简介')}<input
                maxLength={1024}
                value={draft.summary}
                onChange={(e) => edit({ ...draft, summary: e.target.value })}
                placeholder={tr('一句话说明用途')}
              />
            </label>
            <label>
              {tr('技能说明')}<textarea
                required
                maxLength={16000}
                rows={9}
                value={draft.instructions}
                onChange={(e) => edit({ ...draft, instructions: e.target.value })}
                placeholder={tr('写下输入素材、执行步骤和期望的结果…')}
              />
            </label>
            <div className="skill-actions">
              <button type="submit" className="primary">
                <Check />
                {tr('保存技能')}</button>
              <button type="button" onClick={back}>
                {tr('取消')}</button>
            </div>
          </form>
        ) : active ? (
          <article>
            <div className={'skill-icon i-' + active.id}>
              <Mark />
            </div>
            <h1>{active.group === '我的' ? active.title : tr(active.title)}</h1>
            <p>{active.group === '我的' ? active.summary : tr(active.summary)}</p>
            {active.capture ? (
              <>
                {desktop ? (
                  <>
                    <label>
                      {active.capture === 'works' || active.capture === 'research' ? tr('博主主页') : tr('作品链接')}
                      <input
                        value={target}
                        onChange={(e) => {
                          change(e.target.value)
                          fail('')
                        }}
                        placeholder="粘贴抖音分享文案，留空使用当前网页"
                      />
                    </label>
                    {active.capture === 'research' && (
                      <p>按主页展示顺序读取，可能包含置顶。表格保留作品链接和评论编号，省略昵称。</p>
                    )}
                    <div className="skill-limits">
                      {active.capture === 'research' && (
                        <label>
                          最多读取作品数
                          <input
                            type="number"
                            min={1}
                            max={maxWorks}
                            value={works}
                            onChange={(e) => {
                              setWorks(e.target.value)
                              fail('')
                            }}
                          />
                        </label>
                      )}
                      {active.capture !== 'download' && (
                        <label>
                          {active.capture === 'research' ? '每部最多采集评论数' : '最多采集条数'}
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={limit}
                            onChange={(e) => {
                              amount(e.target.value)
                              fail('')
                            }}
                          />
                        </label>
                      )}
                    </div>
                    {active.capture === 'research' && (
                      <div className="research-steps">
                        <span>{tr('评论样本')}</span>
                        <ArrowRight />
                        <span>{tr('3 个选题')}</span>
                        <ArrowRight />
                        <span>{tr('30 秒分镜')}</span>
                      </div>
                    )}
                    <p>保存到「{root?.name ?? '尚未选择项目'}」。需要登录时请在官方页面扫码，完成后重试。</p>
                  </>
                ) : (
                  <p>需要桌面端的内置浏览器。网页端不会读取你的抖音登录信息。</p>
                )}
              </>
            ) : (
              <>
                {cutting &&
                  (desktop ? (
                    <div className="cut-options">
                      <div className="cut-ratios" role="group" aria-label={tr('成片画幅')}>
                        <button aria-pressed={!ratio} onClick={() => setRatio(undefined)}>
                          {tr('跟随素材')}</button>
                        {cutRatios.map((r) => {
                          const Shape =
                            r === '9:16' ? RectangleVertical : r === '16:9' ? RectangleHorizontal : Square
                          return (
                            <button key={r} aria-pressed={r === ratio} onClick={() => setRatio(r)}>
                              <Shape size={15} />
                              {r}
                            </button>
                          )
                        })}
                      </div>
                      <div className="cut-mode" role="group" aria-label={tr('剪辑方式')}>
                        <button aria-pressed={!checkOnly} onClick={() => setCheckOnly(false)}>
                          <strong>{tr('合成预览')}</strong>
                          <span>{tr('检查通过后另存 MP4')}</span>
                        </button>
                        <button aria-pressed={checkOnly} onClick={() => setCheckOnly(true)}>
                          <strong>{tr('只检查素材')}</strong>
                          <span>{tr('列出缺漏，不输出文件')}</span>
                        </button>
                      </div>
                      <p>需要 FFmpeg，没有可在「设置 → 视频工具」一键安装。最多 24 镜、5 分钟，不会重新生成素材。</p>
                    </div>
                  ) : (
                    <p>本地剪辑需要桌面端。请在客户端打开项目，选择分镜表或剪辑清单。</p>
                  ))}
                {active.attach && !desktop && <p>{tr('生成镜头需要桌面客户端。打开项目后即可使用这个技能。')}</p>}
                {attachable && (
                  <p>
                    {tr('技能只用于本轮对话。补充具体要求并发送后，Agent 才会执行。')}{attached && '当前草稿的「' + attached.title + '」将被替换。'}
                  </p>
                )}
                {!!selection.length ? (
                  <label className="skill-table">
                    <input
                      type="checkbox"
                      checked={includeSelection}
                      onChange={(e) => setIncludeSelection(e.target.checked)}
                    />
                    <span title={selection.map((file) => file.path).join('\n')}>
                      {selection.length > 1
                        ? tr('同时引用') + ' ' + selection.length + ' 项 · ' + selectedNames
                        : '同时引用「' + selectedNames + '」'}
                    </span>
                  </label>
                ) : (
                  tableSkill &&
                  desktop && (
                    <p>
                      {cutting
                        ? '可在工作区先打开分镜表或剪辑清单，也可以在对话中补充文件。'
                        : '先在工作区选中或打开评论表，就能在这里一起引用。'}
                    </p>
                  )
                )}
                {cutting || active.attach ? (
                  desktop && (
                    <details>
                      <summary>{cutting ? tr('查看将填入的任务') : tr('查看技能说明')}</summary>
                      <pre>{cutting ? cutPrompt(ratio, checkOnly) : active.instructions}</pre>
                    </details>
                  )
                ) : (
                  <pre>{active.instructions}</pre>
                )}
              </>
            )}
            <div className="skill-actions">
              {active.capture && desktop && (
                <button className="primary" onClick={() => run(active, 'capture')}>
                  {active.capture === 'research' ? tr('仅采集评论') : tr('运行技能')}
                  <ArrowRight />
                </button>
              )}
              {attachable && (
                <button className="primary" onClick={() => run(active, 'attach')}>
                  {tr('加到对话')}<ArrowRight />
                </button>
              )}
              {active.attach && desktop && (
                <button
                  onClick={() =>
                    edit({
                      id: crypto.randomUUID(),
                      group: '我的',
                      title: active.title + ' · 副本',
                      summary: active.summary,
                      instructions: active.instructions,
                    })
                  }
                >
                  <Copy />
                  {tr('复制为个人技能')}</button>
              )}
              {!active.attach && ((!active.capture && !cutting) || desktop) && (
                <button
                  className={active.capture || attachable ? '' : 'primary'}
                  onClick={() => run(active, 'insert')}
                >
                  {active.capture === 'research' ? tr('填入完整策划任务') : attachable ? tr('填入正文') : tr('填入对话')}
                  <ArrowRight />
                </button>
              )}
              {active.capture && desktop && (
                <button
                  onClick={() =>
                    void window.desktop.browser
                      .run({ kind: 'open', url: 'https://www.douyin.com/' })
                      .catch((e) => fail(e.message))
                  }
                >
                  {tr('打开抖音')}</button>
              )}
              {active.group === '我的' && (
                <>
                  <button onClick={() => exportSkill(active)}>
                    <Download />
                    {tr('导出 SKILL.md')}</button>
                  <button onClick={() => edit(active)}>
                    <Pencil />
                    {tr('编辑')}</button>
                  <button
                    onClick={() => (deleting ? persist(skills.filter((s) => s.id !== active.id)) : confirm(true))}
                  >
                    {deleting ? tr('确认删除') : tr('删除')}
                  </button>
                </>
              )}
            </div>
          </article>
        ) : (
          <>
            <div className="skill-intro">
              <div>
                <h1>{tr('技能中心')}</h1>
                <p>{tr('把常用的创作步骤留给每个项目。')}</p>
              </div>
              <div className="skill-library-actions">
                <input
                  hidden
                  ref={picker}
                  type="file"
                  accept=".md,text/markdown"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void importSkill(file)
                  }}
                />
                <button onClick={() => picker.current?.click()}>
                  <Upload />
                  {tr('导入 SKILL.md')}</button>
                <button
                  className="primary"
                  onClick={() =>
                    edit({ id: crypto.randomUUID(), title: '', group: '我的', summary: '', instructions: '' })
                  }
                >
                  <Plus />
                  {tr('新建技能')}</button>
              </div>
            </div>
            <div className="skill-filter">
              {['全部', '采集', '创作', '我的'].map((g) => (
                <button key={g} aria-pressed={g === group} onClick={() => filter(g)}>
                  {tr(g)}
                </button>
              ))}
              <label>
                <Search />
                <input
                  aria-label={tr('搜索技能')}
                  placeholder={tr('搜索技能')}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            </div>
            <div className="skill-grid">
              {list.map((s) => {
                const Icon = icons[s.id] ?? WandSparkles
                return (
                  <button className="skill-card" key={s.id} onClick={() => select(s)}>
                    <div>
                      <span className={'skill-icon i-' + s.id}>
                        <Icon />
                      </span>
                      <small>{s.output ? tr('桌面端 ·') + ' ' + tr(s.output) : s.group === '我的' ? tr('我的技能') : tr('对话')}</small>
                    </div>
                    <strong>{s.group === '我的' ? s.title : tr(s.title)}</strong>
                    <p>{s.group === '我的' ? s.summary : tr(s.summary)}</p>
                  </button>
                )
              })}
            </div>
            {!list.length && <p>{query ? tr('没有匹配的技能') : tr('还没有个人技能，点击「新建技能」开始。')}</p>}
          </>
        )}
        {error && (active || draft) && <p role="alert">{error}</p>}
      </main>
    </section>
  )
}
