import { useT } from '../preferences/i18n'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpCircle, Check, Copy, Download, FileText, FolderOpen, Pencil, Plus, Search, Sparkles, TriangleAlert, Upload, WandSparkles, X } from 'lucide-react'
import { agreed, installSkill, loadSkills, plain, removeSkill, saveSkill, useSkills } from './skillCatalog'
import { skillGuide, type SkillDraft, type SkillInfo } from '@core/skills'
import { maxSkillBytes, maxSkillText, readSkillDocument, writeSkillDocument } from '@core/skillDocument'
import { Select } from '../ui/Select'
import { showPopup } from '../ui/CanvasMenu'
import { toast } from '../ui/ops'
import { referenceEntries } from '../agent/actions'
import { desktop, native, phone } from '../sources/runtime'
import { draftKey, useAgent } from '../agent/store'
import { useUi, workspaceReference } from '../ui/store'
import { leaveLists } from '../mobile/pages'
import './skills.css'

type Group = '全部' | '我的' | '项目' | '可安装'
const groupOf = (scope?: string): Group => (scope === 'project' ? '项目' : scope === 'library' ? '可安装' : '我的')

export function SkillCenter({ close }: { close: () => void }) {
  const tr = useT()
  const picker = useRef<HTMLInputElement>(null)
  const root = useUi((s) => s.root)
  const skills = useSkills((s) => s.list)
  const [query, search] = useState('')
  const [group, filter] = useState<Group>('全部')
  const [chosen, select] = useState<string>()
  // The page follows the folder: an edit made elsewhere shows at once.
  const active = skills.find((s) => s.id === chosen)
  const [draft, edit] = useState<SkillDraft & { imported?: boolean }>()
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  const [deleting, confirm] = useState(false)
  useEffect(() => {
    const load = () => void loadSkills().catch((e) => fail(plain(e)))
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [root?.path])
  const [includeSelection, setIncludeSelection] = useState(true)
  const current = useUi(workspaceReference)
  const multiple = useUi((s) => (!s.preview && s.browser !== 'visible' && s.mode === 'canvas' ? s.multiSelection : null))
  const attached = useAgent((s) => s.drafts[draftKey(s)]?.skill)
  const selection = !desktop ? [] : multiple?.length ? multiple : current ? [current] : []
  const selectedNames = selection.map((file) => file.name).join('、')
  // Those of the library have names in every language. Installed, a skill is its owner's text.
  const name = (text: string, s: SkillInfo) => (s.scope === 'library' ? tr(text) : text)
  const needle = query.trim().toLowerCase()
  const found = skills.filter((s) => (group === '全部' || groupOf(s.scope) === group) && [s.title, s.summary, name(s.title, s), name(s.summary, s)].join(' ').toLowerCase().includes(needle))
  const list = found.filter((s) => s.scope !== 'library'), library = found.filter((s) => s.scope === 'library')

  function back() {
    fail('')
    confirm(false)
    edit(undefined)
    select(undefined)
    setIncludeSelection(true)
  }
  const create = () => edit({ scope: group === '项目' && root ? 'project' : 'user', title: '', summary: '', instructions: '' })
  async function importSkill(file: File) {
    fail('')
    try {
      if (file.size > maxSkillBytes) throw Error('SKILL.md 超过 160 KB，请把资料拆到同一文件夹的其他文件里')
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
  async function update(action: () => Promise<unknown>, group: Group) {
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
  async function install(skill: SkillInfo) {
    fail('')
    work(true)
    try {
      const made = await installSkill(skill)
      if (made) select(made.id)
    } catch (error) {
      fail(plain(error))
    } finally {
      work(false)
    }
  }
  const card = (s: SkillInfo) => (
    <button className="skill-card" key={s.id} onClick={() => select(s.id)} data-problem={!!s.problem || undefined}>
      <div>
        <span className="skill-icon">{s.problem ? <TriangleAlert /> : <WandSparkles />}</span>
        <small>{s.scope === 'library' ? tr('可安装') : s.scope === 'project' ? tr('项目技能') + (s.ask ? ' · ' + tr('未确认') : '') : tr('我的技能') + (s.update ? ' · ' + tr('有新版本') : '')}</small>
      </div>
      <strong>{name(s.title, s)}</strong>
      <p>{s.problem ? tr(s.problem) : name(s.summary, s)}</p>
    </button>
  )
  /** On to the conversation, where the person says what it is about and sends it. */
  function converse() {
    leaveLists()
    useAgent.getState().setView(window.innerWidth <= 690 ? 'conversation' : 'split')
    close()
    requestAnimationFrame(() => document.getElementById('agent-prompt')?.focus())
  }
  async function use(skill: SkillInfo) {
    if (!(await agreed(skill))) return
    if (!desktop) window.dispatchEvent(new CustomEvent('app:apply-skill', { detail: skill.instructions }))
    else {
      if (selection.length && includeSelection && !referenceEntries(selection)) return
      useAgent.getState().setSkill({ title: skill.title, instructions: skill.instructions, id: skill.id })
    }
    converse()
  }
  function askAgent() {
    const agent = useAgent.getState()
    agent.setSkill({ title: tr('写一个技能'), instructions: skillGuide })
    // What it should be about is for the person to say.
    if (!agent.drafts[draftKey(agent)]?.text) agent.draft(tr('帮我写一个技能：'))
    converse()
  }
  const actions = (
    <>
      <button onClick={(e) => void openImport(e.currentTarget)} aria-haspopup={native ? 'menu' : undefined}>
        <Upload />
        {native ? tr('导入') : tr('导入 SKILL.md')}
      </button>
      {desktop && root && (
        <button onClick={askAgent}>
          <Sparkles />
          {tr('让 Agent 来写')}
        </button>
      )}
      <button className="primary" onClick={create}>
        <Plus />
        {tr('新建技能')}
      </button>
    </>
  )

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
        {error && !active && !draft && <p role="alert" className="skill-error">{error}</p>}
        {draft ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!draft.title.trim() || !draft.instructions.trim()) return fail(tr('请填写名称和技能说明'))
              const { imported: _, ...skill } = draft
              void update(() => saveSkill({ ...skill, title: skill.title.trim(), summary: skill.summary || skill.instructions.slice(0, 80) }), groupOf(skill.scope))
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
              {tr('名称')}
              <input required maxLength={64} value={draft.title} onChange={(e) => edit({ ...draft, title: e.target.value })} placeholder={tr('例如，短视频选题分析')} />
            </label>
            <label>
              {tr('简介')}
              <input maxLength={1024} value={draft.summary} onChange={(e) => edit({ ...draft, summary: e.target.value })} placeholder={tr('一句话说明用途')} />
            </label>
            <label>
              {tr('技能说明')}
              <textarea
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
                {tr('保存技能')}
              </button>
              <button type="button" onClick={back}>{tr('取消')}</button>
            </div>
          </form>
        ) : active ? (
          <article>
            <div className="skill-icon">{active.problem ? <TriangleAlert /> : <WandSparkles />}</div>
            <h1>{name(active.title, active)}</h1>
            <p>{name(active.summary, active)}</p>
            {active.problem && <p role="alert">{tr(active.problem)}</p>}
            {active.ask && <p className="skill-note">{active.ask === 'changed' ? tr('这个技能在你确认之后有变化，使用前会再问一次。') : tr('这个技能来自项目，第一次使用前会先问你。')}</p>}
            {active.scope === 'library' && <p className="skill-note quiet">{tr('安装后放在「我的」里，可以按自己的做法修改。不安装，Agent 也能完成这类任务。')}</p>}
            {active.update && <p className="skill-note quiet">{active.update === 'edited' ? tr('这个技能有新版本。你改过它，更新会替换你的版本。') : tr('这个技能有新版本。')}</p>}
            {!active.problem && (
              <>
                {desktop && active.scope !== 'library' && (
                  <p>
                    {tr('技能只用于本轮对话。补充具体要求并发送后，Agent 才会执行。')}
                    {attached && '当前草稿的「' + attached.title + '」将被替换。'}
                  </p>
                )}
                {!!selection.length && active.scope !== 'library' && (
                  <label className="skill-table">
                    <input type="checkbox" checked={includeSelection} onChange={(e) => setIncludeSelection(e.target.checked)} />
                    <span title={selection.map((file) => file.path).join('\n')}>
                      {selection.length > 1 ? tr('同时引用') + ' ' + selection.length + ' 项 · ' + selectedNames : '同时引用「' + selectedNames + '」'}
                    </span>
                  </label>
                )}
                <pre>{active.instructions}</pre>
                {!!active.files.length && (
                  <details className="skill-files">
                    <summary>{tr('附带文件')} · {active.files.length}</summary>
                    <ul>{active.files.slice(0, 60).map((file) => <li key={file}><FileText />{file}</li>)}</ul>
                    {active.files.length > 60 && <p>…</p>}
                  </details>
                )}
              </>
            )}
            {active.scope === 'library' ? (
              <div className="skill-actions">
                <button className="primary" disabled={busy} onClick={() => void install(active)}>
                  <Download />
                  {tr('安装')}
                </button>
              </div>
            ) : <div className="skill-actions">
              {!active.problem && (
                <button className="primary" onClick={() => void use(active)}>
                  {desktop ? tr('加到对话') : tr('填入对话')}
                  <ArrowRight />
                </button>
              )}
              {active.update && !phone && (
                <button disabled={busy} onClick={() => void install(active)}>
                  <ArrowUpCircle />
                  {tr('更新')}
                </button>
              )}
              {active.scope === 'project' && !active.problem && (
                <button disabled={busy} onClick={async () => { if (await agreed(active)) void update(() => window.desktop.skills.copy(active.id).then(loadSkills), '我的') }}>
                  <Copy />
                  {tr('存为个人技能')}
                </button>
              )}
              {native ? (
                <button onClick={() => void window.desktop.skills.reveal(active.id).catch((e) => fail(plain(e)))}>
                  <FolderOpen />
                  {tr('打开文件夹')}
                </button>
              ) : !active.problem && !active.files.length && (
                <button onClick={() => exportSkill(active)}>
                  <Download />
                  {tr('导出 SKILL.md')}
                </button>
              )}
              {!active.problem && (
                <button onClick={() => edit({ id: active.id, scope: active.scope === 'project' ? 'project' : 'user', title: active.title, summary: active.summary, instructions: active.instructions, slug: active.slug })}>
                  <Pencil />
                  {tr('编辑')}
                </button>
              )}
              <button disabled={busy} onClick={() => (deleting ? void update(() => removeSkill(active.id), groupOf(active.scope)) : confirm(true))}>
                {deleting ? tr('确认删除') : tr('删除')}
              </button>
            </div>}
          </article>
        ) : !skills.length ? (
          <div className="skill-empty">
            <div className="skill-icon"><WandSparkles /></div>
            <h1>{tr('把你的做法教给 Agent')}</h1>
            <p>{tr('反复用到的步骤、风格和标准，写成技能，对话时输入 / 就能用。平常的任务不需要技能，直接说就行。')}</p>
            <div className="skill-actions">{actions}</div>
          </div>
        ) : (
          <>
            <div className="skill-intro">
              <div>
                <h1>{tr('技能中心')}</h1>
                <p>{list.length || query || group !== '全部' ? tr('把常用的创作步骤留给每个项目。') : tr('反复用到的步骤、风格和标准，写成技能，对话时输入 / 就能用。平常的任务不需要技能，直接说就行。')}</p>
              </div>
              <div className="skill-library-actions">{actions}</div>
            </div>
            <div className="skill-filter">
              {(['全部', '我的', ...(desktop ? ['项目' as const] : []), ...(desktop && !phone ? ['可安装' as const] : [])] as Group[]).map((g) => (
                <button key={g} aria-pressed={g === group} onClick={() => filter(g)}>{tr(g)}</button>
              ))}
              <label>
                <Search />
                <input aria-label={tr('搜索技能')} placeholder={tr('搜索技能')} value={query} onChange={(e) => search(e.target.value)} />
              </label>
            </div>
            {!!list.length && <div className="skill-grid">{list.map(card)}</div>}
            {!!library.length && (
              <>
                {group !== '可安装' && <h2 className="skill-section">{tr('可以安装')}</h2>}
                <div className="skill-grid">{library.map(card)}</div>
              </>
            )}
            {!found.length && <p>{query ? tr('没有匹配的技能') : group === '可安装' ? tr('都已经安装了。') : group === '项目' ? tr('这个项目还没有技能。放在项目的 .bohu/skills 里，会随项目一起分享。') : tr('还没有个人技能，点击「新建技能」开始。')}</p>}
          </>
        )}
        {error && (active || draft) && <p role="alert">{error}</p>}
      </main>
    </section>
  )
}
