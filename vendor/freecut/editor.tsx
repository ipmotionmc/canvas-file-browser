import { Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router'
import { i18n, i18nReady } from '@/i18n'
import { GlobalTooltip } from '@/components/ui/global-tooltip'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ErrorBoundary } from '@/components/error-boundary'
import { Toaster } from '@/components/ui/sonner'
import { toast } from 'sonner'
import { Editor } from '@/features/editor/components/editor'
import { CURRENT_SCHEMA_VERSION } from '@/shared/projects/migrations'
import { createProject, getProject } from '@/infrastructure/storage'
import { createProjectObject } from '@/features/projects/utils/project-helpers'
import { setWorkspaceRoot } from '@/infrastructure/storage/workspace-fs/root'
import { useTimelineSettingsStore } from '@/features/timeline/stores/timeline-settings-store'
import { saveTimeline } from '@/features/timeline/stores/timeline-persistence'
import { useItemsStore } from '@/features/timeline/stores/items-store'
import { useTimelineCommandStore } from '@/features/timeline/stores/timeline-command-store'
import { useTransitionsStore } from '@/features/timeline/stores/transitions-store'
import { useKeyframesStore } from '@/features/timeline/stores/keyframes-store'
import { useEditorStore } from '@/shared/state/editor'
import { usePlaybackStore } from '@/shared/state/playback'
import { useProjectStore } from '@/features/projects/stores/project-store'
import { mount, saveResult, idle, lastProject, PROJECT } from './workspace'
import { pick } from './picker'
import { describe, edit, exportFilm, takeOver, type OldProject } from './commands'
import words from './zh.json'
import '@/index.css'
import './bohu.css'

declare const bohu: any
const g = globalThis as any

async function start() {
  const { target } = await bohu.ready
  performance.mark('page')
  setWorkspaceRoot((await mount()) as any)
  performance.mark('mounted')
  const project = await getProject(PROJECT)
  // Until it was saved once there is nothing to lose by looking at the older file again.
  const old: OldProject | undefined = project?.timeline ? undefined : await bohu.files.read('timeline.json').then((r: any) => { const value = JSON.parse(r.text); return Array.isArray(value.clips) ? value : undefined }).catch(() => undefined)
  if (!project) await createProject(createProjectObject({ name: target.name.replace(/\.cut$/i, ''), width: old?.width ?? 1920, height: old?.height ?? 1080, fps: old?.fps ?? 30 }, PROJECT))
  g.showOpenFilePicker = pick
  g.bohuSave = async (name: string, blob: Blob) => {
    name = name.replace(/^export-\d+/, target.name.replace(/\.cut$/i, ''))
    const id = toast.loading('正在保存 ' + name)
    try { toast.success('已保存到 ' + await saveResult(name, blob, (n) => toast.loading(`正在保存 ${name} · ${Math.round(n * 100)}%`, { id })), { id }) }
    catch (error) { toast.error('保存失败：' + (error as Error).message, { id }) }
  }
  g.bohuCut = { describe, edit, export: exportFilm, save: async () => { await saveTimeline(PROJECT); await idle() } }
  useTimelineSettingsStore.subscribe((s, old) => { if (s.isDirty !== old.isDirty) void bohu.ui.dirty(s.isDirty) })
  // Saved a moment after the last change. Closing the tab must not lose work, and the button is for the impatient.
  let timer: any
  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(async () => {
      if (!useTimelineSettingsStore.getState().isDirty) return
      if (usePlaybackStore.getState().isPlaying) return later()
      try { await saveTimeline(PROJECT) } catch (error) { toast.error('自动保存失败：' + (error as Error).message, { id: 'autosave' }) }
    }, 2500)
  }
  // Stepping back is a change like any other. The editor itself forgets that, and what was undone would return.
  useTimelineCommandStore.subscribe((s, old) => { if (s.redoStack !== old.redoStack && s.undoStack !== old.undoStack && (s.undoStack.length || s.redoStack.length)) useTimelineSettingsStore.getState().markDirty() })
  for (const store of [useItemsStore, useTransitionsStore, useKeyframesStore, useTimelineSettingsStore] as any[]) store.subscribe(() => { if (useTimelineSettingsStore.getState().isDirty) later() })
  bohu.on('change', async () => {
    const text = await bohu.files.read('project.json').then((r: any) => r.text, () => '')
    if (!text || text === lastProject()) return
    if (useTimelineSettingsStore.getState().isDirty) toast.warning('工程被别处修改，保存会覆盖那边的内容', { action: { label: '改用新内容', onClick: () => location.reload() } })
    else location.reload()
  })

  // Beside a conversation there is little room, and the picture needs it most. Panels opened by hand stay until the room changes again.
  let room = 0, wide = {}
  const fit = () => {
    const now = innerWidth < 640 ? 2 : innerWidth < 1040 ? 1 : 0
    if (now === room) return
    if (!room) wide = { mediaFullColumn: useEditorStore.getState().mediaFullColumn, propertiesFullColumn: useEditorStore.getState().propertiesFullColumn }
    room = now
    // The timeline then runs below the panels instead of beside them.
    useEditorStore.setState({ rightSidebarOpen: now < 1, leftSidebarOpen: now < 2, ...(now ? { mediaFullColumn: false, propertiesFullColumn: false } : wide) })
  }
  addEventListener('resize', fit)
  fit()

  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const editor = createRoute({
    getParentRoute: () => rootRoute, path: '/editor/$projectId', gcTime: 0,
    loader: async () => {
      const project = (await getProject(PROJECT))!, storedSchemaVersion = project.schemaVersion ?? 1
      return {
        project: { id: project.id, name: project.name, width: project.metadata.width, height: project.metadata.height, fps: project.metadata.fps, backgroundColor: project.metadata.backgroundColor },
        migration: { storedSchemaVersion, currentSchemaVersion: CURRENT_SCHEMA_VERSION, requiresUpgrade: storedSchemaVersion < CURRENT_SCHEMA_VERSION },
      }
    },
    component: function Page() { const data = editor.useLoaderData() as any; return <Editor projectId={PROJECT} project={data.project} migration={data.migration} /> },
  })
  const opened = async () => {
    performance.mark('loaded')
    if (old?.clips.length) {
      const { lost, problem } = await takeOver(old, target.path) as { lost: string[]; problem?: string }
      if (problem || lost.length) toast.warning('旧工程没有完全转过来', { description: problem ?? '找不到：' + lost.join('、'), duration: 15_000 }); else toast.success('已转换旧的剪辑工程')
    }
    g.bohuCut.ready = true
    void bohu.agent.serve({ describe, edit, export: exportFilm })
  }
  // Only once the project is on screen, or the first steps would be overwritten by loading it.
  const serve = () => { if (useProjectStore.getState().currentProject && !useTimelineSettingsStore.getState().isTimelineLoading) { stop(); void opened() } }
  const stops = [useProjectStore.subscribe(() => serve()), useTimelineSettingsStore.subscribe(() => serve())]
  const stop = () => stops.forEach((s) => s())
  const router = createRouter({ routeTree: rootRoute.addChildren([editor]), history: createMemoryHistory({ initialEntries: ['/editor/' + PROJECT] }) } as any)
  await i18nReady
  performance.mark('words')
  i18n.addResourceBundle('zh', 'translation', words, true, true)
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary level="app">
      <TooltipProvider delayDuration={300}>
        <Suspense fallback={null}><RouterProvider router={router as any} /></Suspense>
        <GlobalTooltip />
        <Toaster />
      </TooltipProvider>
    </ErrorBoundary>,
  )
}
start().catch((error) => { console.error(error); document.getElementById('root')!.textContent = '无法打开剪辑工程：' + error.message })
