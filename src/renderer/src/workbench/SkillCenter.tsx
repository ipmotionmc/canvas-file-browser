import { useT } from '../preferences/i18n'
import { useEffect, useRef, useState } from 'react'
import {
  FileText,
  FolderOpen,
  PenLine,
  Sparkles,
  TriangleAlert,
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
import { agreed, loadSkills, plain, removeSkill, saveSkill, useSkills } from './skillCatalog'
import { Select } from '../ui/Select'
import { showPopup } from '../ui/CanvasMenu'
import { toast } from '../ui/ops'
import { skillPrompt, cutChoices, cutRatios, ownSkill, type CutRatio, type SkillDraft, type SkillInfo } from '@core/skills'
import { defaultWorkLimit, maxWorks, shareAddress, targetPage } from '@core/douyin'
import { maxSkillBytes, maxSkillText, readSkillDocument, writeSkillDocument } from '@core/skillDocument'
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
  'storyboard-production': Video,
  'write-skill': PenLine,
  'creative-memory': BookOpen,
  'film-review': ScanEye,
  'revise-shot': Scissors,
  works: Layers3,
  download: Download,
  insight: ChartNoAxesColumn,
  story: Clapperboard,
  review: TextSearch,
}
const filterOf = (scope?: string) => (scope === 'project' ? '项目' : '我的')
export function SkillCenter({ close }: { close: () => void }) {
  const tr = useT()
  const picker = useRef<HTMLInputElement>(null)
  const root = useUi((s) => s.root)
  const skills = useSkills((s) => s.list)
  const [query, search] = useState('')
  const [group, filter] = useState('全部')
  const [chosen, select] = useState<string>()
  // The page follows the folder: an edit made elsewhere shows at once.
  const active = skills.find((s) => s.id === chosen)
  const [draft, edit] = useState<SkillDraft & { imported?: boolean }>()
  const [busy, work] = useState(false)
  useEffect(() => {
    const load = () => void loadSkills().catch((e) => fail(plain(e)))
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [root?.path])
  const [target, change] = useState('')
  const [works, setWorks] = useState(String(defaultWorkLimit))
  const [limit, amount] = useState('100')
  const [error, fail] = useState('')
  const [deleting, confirm] = useState(false)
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
  const mine = !!active && ownSkill(active)
  const attachable = desktop && !active?.problem && (active?.attach || mine)
  const selection =
    attachable && multiple?.length
      ? multiple
      : desktop && current && (attachable || (tableSkill && current.kind === 'file' && isCsv(current.name)))
        ? [current]
        : []
  const selectedNames = selection.map((file) => file.name).join('、')
  const list = skills.filter(
    (s) =>
      (!s.capture || native || !desktop) &&
      (group === '全部' || s.group === group) &&
      [s.title, s.summary, tr(s.title), tr(s.summary), s.output ?? ''].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  )
  const Mark = icons[active?.id ?? ''] ?? WandSparkles
  const cutText = cutting ? [active!.instructions, cutChoices(ratio, checkOnly)].filter(Boolean).join('\n') : ''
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
      const { title, summary, instructions, slug } = readSkillDocument(await file.text(), '')
      edit({ title, summary, instructions, slug, scope: 'user', imported: true })
    } catch (error) {
      fail(error instanceof Error ? error.message : '技能文件读取失败')
    }
  }
  async function importFolder() {
    fail('')
    try {
      const result = await window.desktop.skills.pick()
      if (!result) return
      await loadSkills()
      if (result.made.length) {
        filter('我的')
        search('')
        toast(tr('已导入技能') + (result.made.length > 1 ? ' · ' + result.made.length : ''), { kind: 'ok' })
        if (result.made.length === 1) select(result.made[0])
      }
      if (result.failed.length) fail(result.failed.join('\n'))
    } catch (error) {
      fail(plain(error))
    }
  }
  async function openImport(button: HTMLButtonElement) {
    if (!native) return picker.current?.click()
    const rect = button.getBoundingClientRect()
    const id = await showPopup([{ id: 'directory', label: tr('技能文件夹…') }, { id: 'document', label: tr('SKILL.md 文件…') }], rect.left, rect.bottom + 5)
    if (id === 'directory') void importFolder()
    else if (id) picker.current?.click()
  }
  function exportSkill(skill: SkillInfo) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([writeSkillDocument(skill)], { type: 'text/markdown;charset=utf-8' }))
    link.download = 'SKILL.md'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  async function update(action: () => Promise<unknown>, group = filterOf(draft?.scope)) {
    fail('')
    work(true)
    try {
      await action()
      back()
      filter(group)
      search('')
    } catch (error) {
      fail(plain(error))
    } finally {
      work(false)
    }
  }
  async function run(skill: SkillInfo, mode: 'capture' | 'attach' | 'insert') {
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
    if (!(await agreed(skill))) return
    const agent = useAgent.getState()
    const text = cutting ? cutText : skillPrompt(skill, url ?? '', n, workLimit)
    const attach = mode === 'attach'
    const withFiles = selection.length > 0 && includeSelection
    if (withFiles && !referenceEntries(selection, attach ? undefined : text)) return
    if (attach) {
      agent.setSkill({ title: skill.title, instructions: text, ...(skill.scope !== 'builtin' && { id: skill.id }) })
      // Writing a skill starts from what it is about, which only the person knows.
      if (skill.id === 'write-skill' && !agent.drafts[draftKey(agent)]?.text) agent.draft(tr('帮我写一个技能：'))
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
        {error && !active && !draft && <p role="alert" className="skill-error">{error}</p>}
        {draft ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!draft.title.trim() || !draft.instructions.trim()) return fail(tr('请填写名称和技能说明'))
              const { imported: _, ...skill } = draft
              void update(() => saveSkill({ ...skill, title: skill.title.trim(), summary: skill.summary || skill.instructions.slice(0, 80) }))
            }}
          >
            <h1>{draft.id ? tr('编辑技能') : tr('新建技能')}</h1>
            <p>
              {draft.imported ? tr('导入预览。只含说明文字，带脚本或资料的技能请导入整个文件夹。')
                : desktop ? tr('技能是一个文件夹，里面的 SKILL.md 就是下面的内容。') : tr('保存在本机，所有项目和会话均可使用。使用时先填入对话草稿。')}
            </p>
            {desktop && !draft.id && (
              <div className="skill-place">
                <span>{tr('保存到')}</span>
                <Select
                  label={tr('保存到')}
                  value={draft.scope}
                  options={[
                    { value: 'user', label: tr('我的 · 所有项目可用') },
                    ...(root ? [{ value: 'project' as const, label: tr('当前项目') + ' · ' + root.name }] : []),
                  ]}
                  onChange={(scope) => edit({ ...draft, scope })}
                />
              </div>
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
                maxLength={maxSkillText}
                rows={9}
                value={draft.instructions}
                onChange={(e) => edit({ ...draft, instructions: e.target.value })}
                placeholder={tr('写下输入素材、执行步骤和期望的结果…')}
              />
            </label>
            <div className="skill-actions">
              <button type="submit" className="primary" disabled={busy}>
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
            <h1>{mine ? active.title : tr(active.title)}</h1>
            <p>{mine ? active.summary : tr(active.summary)}</p>
            {active.problem && <p role="alert">{tr(active.problem)}</p>}
            {active.ask && <p className="skill-note">{active.ask === 'changed' ? tr('这个技能在你确认之后有变化，使用前会再问一次。') : tr('这个技能来自项目，第一次使用前会先问你。')}</p>}
            {active.problem ? null : active.capture ? (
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
                      <pre>{cutting ? cutText : active.instructions}</pre>
                    </details>
                  )
                ) : (
                  <pre>{active.instructions}</pre>
                )}
                {!!active.files.length && (
                  <details className="skill-files">
                    <summary>{tr('附带文件')} · {active.files.length}</summary>
                    <ul>{active.files.slice(0, 60).map((file) => <li key={file}><FileText />{file}</li>)}</ul>
                    {active.files.length > 60 && <p>…</p>}
                  </details>
                )}
              </>
            )}
            <div className="skill-actions">
              {active.capture && desktop && (
                <button className="primary" onClick={() => void run(active, 'capture')}>
                  {active.capture === 'research' ? tr('仅采集评论') : tr('运行技能')}
                  <ArrowRight />
                </button>
              )}
              {attachable && (
                <button className="primary" onClick={() => void run(active, 'attach')}>
                  {tr('加到对话')}<ArrowRight />
                </button>
              )}
              {active.attach && desktop && (
                <button
                  onClick={() =>
                    edit({
                      scope: 'user',
                      title: tr(active.title) + ' · ' + tr('副本'),
                      summary: active.summary,
                      instructions: active.instructions,
                    })
                  }
                >
                  <Copy />
                  {tr('复制为个人技能')}</button>
              )}
              {!active.attach && !active.problem && !active.files.length && ((!active.capture && !cutting) || desktop) && (
                <button
                  className={active.capture || attachable ? '' : 'primary'}
                  onClick={() => void run(active, 'insert')}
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
              {mine && (
                <>
                  {active.scope === 'project' && !active.problem && (
                    <button disabled={busy} onClick={async () => { if (await agreed(active)) void update(() => window.desktop.skills.copy(active.id).then(loadSkills), '我的') }}>
                      <Copy />
                      {tr('存为个人技能')}</button>
                  )}
                  {native && (
                    <button onClick={() => void window.desktop.skills.reveal(active.id).catch((e) => fail(plain(e)))}>
                      <FolderOpen />
                      {tr('打开文件夹')}</button>
                  )}
                  {!active.problem && !active.files.length && !native && (
                    <button onClick={() => exportSkill(active)}>
                      <Download />
                      {tr('导出 SKILL.md')}</button>
                  )}
                  {!active.problem && (
                    <button onClick={() => edit({ id: active.id, scope: active.scope === 'project' ? 'project' : 'user', title: active.title, summary: active.summary, instructions: active.instructions, slug: active.slug })}>
                      <Pencil />
                      {tr('编辑')}</button>
                  )}
                  <button disabled={busy} onClick={() => (deleting ? void update(() => removeSkill(active.id), filterOf(active.scope)) : confirm(true))}>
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
                <button onClick={(e) => void openImport(e.currentTarget)} aria-haspopup={native ? 'menu' : undefined}>
                  <Upload />
                  {native ? tr('导入') : tr('导入 SKILL.md')}</button>
                {desktop && root && skills.some((s) => s.id === 'write-skill') && (
                  <button onClick={() => void run(skills.find((s) => s.id === 'write-skill')!, 'attach')}>
                    <Sparkles />
                    {tr('让 Agent 来写')}</button>
                )}
                <button
                  className="primary"
                  onClick={() =>
                    edit({ scope: group === '项目' && root ? 'project' : 'user', title: '', summary: '', instructions: '' })
                  }
                >
                  <Plus />
                  {tr('新建技能')}</button>
              </div>
            </div>
            <div className="skill-filter">
              {['全部', '采集', '创作', '我的', ...(desktop ? ['项目'] : [])].map((g) => (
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
                const Icon = s.problem ? TriangleAlert : (icons[s.id] ?? WandSparkles)
                return (
                  <button className="skill-card" key={s.id} onClick={() => select(s.id)} data-problem={!!s.problem || undefined}>
                    <div>
                      <span className={'skill-icon i-' + s.id}>
                        <Icon />
                      </span>
                      <small>{s.output ? tr('桌面端 ·') + ' ' + tr(s.output) : s.scope === 'project' ? tr('项目技能') + (s.ask ? ' · ' + tr('未确认') : '') : ownSkill(s) ? tr('我的技能') : tr('对话')}</small>
                    </div>
                    <strong>{ownSkill(s) ? s.title : tr(s.title)}</strong>
                    <p>{s.problem ? tr(s.problem) : ownSkill(s) ? s.summary : tr(s.summary)}</p>
                  </button>
                )
              })}
            </div>
            {!list.length && <p>{query ? tr('没有匹配的技能') : group === '项目' ? tr('这个项目还没有技能。放在项目的 .bohu/skills 里，会随项目一起分享。') : tr('还没有个人技能，点击「新建技能」开始。')}</p>}
          </>
        )}
        {error && (active || draft) && <p role="alert">{error}</p>}
      </main>
    </section>
  )
}
