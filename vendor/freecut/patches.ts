/**
 * Small changes to the editor's sources, made while building. A build fails when one no longer fits, so an update of
 * the editor cannot lose one silently.
 */
export const patches: [file: string, find: RegExp | string, put: string][] = [
  // Media stays where it is in the project. The library only points at it.
  ['src/features/media-library/stores/media-import-actions.ts', /options\?\.storageMode \?\? 'copy'|(?<=storageMode: )'copy'/g, "'link'"],
  ['src/features/media-library/components/media-library.tsx', "importMedia({ storageMode: 'copy' })", "importMedia({ storageMode: 'link' })"],
  ['src/features/media-library/services/media-library-service.ts', 'if (await hasMediaSource(id)) return\n', 'if (id) return\n'],
  // `a && b < c,` reads as a template list in current Chromium, and shapes would not draw.
  ['src/infrastructure/gpu-shapes/shape-render-pipeline.ts', 'outlineProgress >= trimStart && outlineProgress < trimEnd,', '(outlineProgress >= trimStart) && (outlineProgress < trimEnd),'],
  // Fonts of this computer. There is nothing to load.
  ['src/shared/typography/font-loader.ts', /const loadPromise = \(async \(\) => \{\s*try \{/, '$&\n      if (config.family) return config.family'],
  ['src/runtime/composition-runtime/utils/scene-assembly.ts', /'Inter'/g, '(/Mac/.test(navigator.platform) ? "PingFang SC" : "Microsoft YaHei")'],
  // Models that would be downloaded are not part of this build, and neither is what needs them.
  ['src/features/editor/components/media-sidebar.tsx', /    \{ id: 'lottie' as const.*\n    \{ id: 'transcript' as const.*\n    \{ id: 'ai' as const.*\n/, ''],
  ['src/features/editor/components/settings-dialog.tsx', /  \{ id: 'ai', labelKey.*\n  \{ id: 'storage', labelKey.*\n/, ''],
  ['src/features/editor/hooks/use-editor-hotkeys.ts', 'hotkeys.OPEN_SCENE_BROWSER,', "'f24',"],
  ['src/features/media-library/components/media-card.tsx', 'showInterpolationGroup: props.canInterpolate && !props.isBroken,\n    showUpscaleGroup: props.canUpscale && !props.isBroken,', 'showInterpolationGroup: false,\n    showUpscaleGroup: false,'],
  ['src/features/media-library/components/media-card.tsx', 'showAiGroup: props.isTaggable && !props.isBroken && !props.isTagging,', 'showAiGroup: false,'],
  ['src/features/media-library/components/media-card.tsx', "props.isTranscribable && !props.isBroken && !props.isTranscribing\n", 'false\n'],
  ['src/features/media-library/components/media-library.tsx', /(aria-label=\{t\('media\.library\.libraryView'\)\}\s+className=")inline-flex/, '$1hidden'],
  ['src/features/timeline/components/timeline-item/item-context-menu.tsx', '{canRemoveFillers && onRemoveFillers && (', '{false && onRemoveFillers && ('],
  ['src/features/timeline/components/timeline-item/item-context-menu.tsx', '{isTextItem && onGenerateAudioFromText && (', '{false && onGenerateAudioFromText && ('],
  ['src/features/timeline/components/timeline-item/item-context-menu.tsx', '{canManageCaptions && onOpenCaptionDialog && (', '{false && onOpenCaptionDialog && ('],
  ['src/features/timeline/components/timeline-item/item-context-menu.tsx', 'useMemo(() => getSceneVerificationModelOptions(), [])', 'useMemo(() => [] as ReturnType<typeof getSceneVerificationModelOptions>, [])'],
  ['src/features/timeline/components/sequence-tabs.tsx', /(<Film className="h-3 w-3" \/>\s+)Main\n/, '$1{(globalThis as any).__bohuName("Main timeline")}\n'],
  // Work is saved a moment after every change. See editor.tsx.
  ['src/features/editor/components/settings-dialog.tsx', /<div (className="flex items-center justify-between">\s+<Label className="text-sm">\{t\('settings\.general\.autoSave'\)\})/, '<div data-bohu-hide $1'],
  ['src/features/editor/components/settings-dialog.tsx', '{autoSaveInterval > 0 && (', '{false && ('],
  // The ruler is painted, so it cannot follow the page's colors by itself. See theme.ts.
  ['src/features/timeline/components/timeline-ruler-viewport-canvas.ts', /'rgba\(255, 255, 255, ([\d.]+)\)'/g, '`rgba(${(globalThis as any).__bohuInk}, $1)`'],
  // Compiling every effect and transition ahead keeps the graphics process busy for seconds, and every other page waits
  // for it. Each one is compiled when it is first used. See lazy.ts.
  ['src/features/editor/components/editor.tsx', '.then((module) => module.prewarmEffectPreviews())', '.then(() => undefined)'],
  ['src/infrastructure/gpu-effects/effects-pipeline.ts', /^import /, "import { Lazy, caught } from '../../../bohu/lazy'\nimport "],
  ['src/infrastructure/gpu-effects/effects-pipeline.ts', /new Map\((shared|this)\.(pipelines|bindGroupLayouts|computePipelines|computeBindGroupLayouts)\)/g, '($1.$2 as any).fork()'],
  ['src/infrastructure/gpu-effects/effects-pipeline.ts', /    for \(const \[id, effect\] of GPU_EFFECT_REGISTRY\) \{[\s\S]*?\n    \}\n(?=    EffectsPipeline\.sharedPipelineState\.set)/, `    const made = new Map<string, any>(), device = this.device
    const all = (id: string) => {
      const effect = GPU_EFFECT_REGISTRY.get(id)!
      if (!made.has(id)) made.set(id, caught<any>((self) => (effect.compute ? EffectsPipeline.prototype.createComputeEffectPipeline : EffectsPipeline.prototype.createEffectPipeline).call(self, id, effect), { device }, ['pipelines', 'bindGroupLayouts', 'computePipelines', 'computeBindGroupLayouts']))
      return made.get(id)
    }
    for (const name of ['pipelines', 'bindGroupLayouts', 'computePipelines', 'computeBindGroupLayouts'])
      (this as any)[name] = new Lazy((id) => all(id)[name], (id) => GPU_EFFECT_REGISTRY.has(id) && !!GPU_EFFECT_REGISTRY.get(id)!.compute === name.startsWith('compute'))
`],
  ['src/infrastructure/gpu-transitions/transition-pipeline.ts', /^import /, "import { Lazy, caught } from '../../../bohu/lazy'\nimport "],
  ['src/infrastructure/gpu-transitions/transition-pipeline.ts', /new Map\((shared|this\.pipelines)\)/g, '($1 as any).fork()'],
  ['src/infrastructure/gpu-transitions/transition-pipeline.ts', /    for \(const \[id, def\] of GPU_TRANSITION_REGISTRY\) \{[\s\S]*?\n    \}\n/, `    const { device, format } = this
    this.pipelines = new Lazy((id) => caught<any>((self) => TransitionPipeline.prototype.createTransitionPipeline.call(self, id, GPU_TRANSITION_REGISTRY.get(id)!), { device, format }, ['pipelines']).pipelines, (id) => GPU_TRANSITION_REGISTRY.has(id)) as any
`],
  ['src/features/timeline/components/timeline-markers.tsx', "background: 'oklch(0.22 0 0 / 0.22)'", "background: 'color-mix(in srgb, var(--foreground) 5%, transparent)'"],
  ['src/features/effects/utils/effect-i18n.ts', 'return definition.name', 'return (globalThis as any).__bohuName(definition.name)'],
  ['src/features/editor/components/media-sidebar.tsx', /(tracking-wider mb-1\.5">\s+)\{category\}/, '$1{t(`effects.categories.${category}`, { defaultValue: category })}'],
  ['src/features/editor/components/editor.tsx', '<AudioMeterPanel />', '<div data-bohu-meter className="contents"><AudioMeterPanel /></div>'],
  ['src/features/preview/components/timecode-display.tsx', 'style={{ width: reservedDisplayWidth }}', 'data-bohu-time $&'],
  ['src/features/editor/components/properties-sidebar/clip-panel/fill-section.tsx', '{BLEND_MODE_LABELS[mode]}', '{(globalThis as any).__bohuName(BLEND_MODE_LABELS[mode])}'],
  ['src/features/editor/components/compose-workspace/motion-layer-row-cells.tsx', '{BLEND_MODE_LABELS[mode]}', '{(globalThis as any).__bohuName(BLEND_MODE_LABELS[mode])}'],
  // A reader that is put away while it starts has not failed, and one read that did not work is worth another try.
  ['src/runtime/renderer/canvas-video-extractor.ts', '  async init(): Promise<boolean> {', '  async init(attempt = 0): Promise<boolean> {'],
  ['src/runtime/renderer/canvas-video-extractor.ts', "      this.logInitFailure('Failed to initialize', { itemId: this.itemId, error }, 'error')", `      if (this.disposed) return false
      if (attempt < 2) {
        try { this.input?.dispose() } catch { /* It is replaced. */ }
        await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
        return this.disposed ? false : this.init(attempt + 1)
      }
$&`],
  // Several tracks should be in sight without dragging.
  ['src/config/editor-layout.ts', 'timelineDefaultSize: 28,', 'timelineDefaultSize: 48,'],
  ['src/shared/state/editor/store.ts', "return 'medium'", "return 'compact'"],
  // Copying in, addresses and archives make no sense where the media already belongs to the project.
  ['src/features/media-library/components/media-library.tsx', '<HeaderActionTooltip label={t(\'media.library.importMediaFromUrl\')}>', '<HeaderActionTooltip label="">'],
  ['src/features/media-library/components/media-library.tsx', 'onClick={() => setShowImportUrlDialog(true)}', '$& hidden data-bohu-hide'],
  ['src/features/media-library/components/media-library.tsx', 'className="flex h-7 w-7 items-center justify-center rounded-r-md border-l', 'data-bohu-hide $&'],
  ['src/features/editor/components/toolbar.tsx', '<DropdownMenuItem onClick={onExportBundle} className="gap-2">', '<DropdownMenuItem onClick={onExportBundle} data-bohu-hide className="gap-2">'],
  ['src/features/editor/components/toolbar.tsx', 'onClick={openWhatsNew}', '$& data-bohu-hide'],
  ['src/features/editor/components/toolbar.tsx', '<LanguageSwitcher size="sm" align="end" side="bottom" />', ''],
  ['src/features/editor/components/toolbar.tsx', 'onClick={handleBackClick}', '$& data-bohu-hide'],
]
