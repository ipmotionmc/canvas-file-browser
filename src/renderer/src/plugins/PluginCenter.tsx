import { invalidatePreviews } from './thumbnail'
import { useEffect, useRef, useState } from 'react'
import { Puzzle, RotateCw, X, WandSparkles } from 'lucide-react'
import { candidate, type Catalog, type Management } from '@core/plugins'
import { useAgent } from '../agent/store'
import { useUi } from '../ui/store'
import { engine } from '../App'
import { resolveTabs } from '../workbench/projectMemory'
import { usePluginText } from './messages'
import './plugins.css'

async function reconcile(root: string, catalog: Catalog) {
  const state = useUi.getState()
  if (state.root?.path !== root) return
  invalidatePreviews()
  state.set({ refresh: state.refresh + 1 })
  await engine?.refreshLoaded()
  const before = useUi.getState()
  if (before.root?.path !== root || !before.tabs.length) return
  const affected = before.tabs.filter(entry => entry.plugin || catalog.items.some(item =>
    item.enabled && item.manifest && candidate(item.manifest.match, entry)))
  if (!affected.length) return
  const resolved = await resolveTabs(affected.map(entry => entry.path), path => window.desktop.resolve(path))
  const matches = new Map(resolved.map(entry => [entry.path, entry]))
  // Keep the host's rich media and seed metadata on unrelated tabs.
  const tabs = before.tabs.flatMap(entry => {
    if (!affected.includes(entry)) return [entry]
    const current = matches.get(entry.path)
    if (!current) return entry.plugin ? [] : [entry]
    return [current.plugin?.digest === entry.plugin?.digest ? entry : current]
  })
  const after = useUi.getState()
  if (after.root !== before.root || after.tabs !== before.tabs || after.preview !== before.preview) return
  const active = before.preview?.files[before.preview.index]
  const next = tabs.find(entry => entry.path === active?.path)
  if (active?.plugin?.digest === next?.plugin?.digest) before.set({ tabs })
  else before.set({ tabs, preview: next ? { files: [next], index: 0, restored: true } : null })
}

export function PluginCenter({ root }: { root: string }) {
  const t = usePluginText()
  const dialog = useRef<HTMLDialogElement>(null)
  const [catalog, setCatalog] = useState<Catalog>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  const ready = useAgent(state => state.loaded && !state.sending && state.projectRoot === root)
  const close = () => useUi.getState().set({ pluginManager: false })

  async function manage(request: Management) {
    setFailed('')
    setBusy(true)
    try {
      const next = await window.desktop.plugins.manage(request)
      setCatalog(next)
      await reconcile(root, next)
    } catch (error) { setFailed(String(error).slice(0, 500)) }
    finally { setBusy(false) }
  }
  useEffect(() => {
    dialog.current?.showModal()
    void manage({ action: 'scan', root })
  }, [root])

  async function sample(name: string, digest: string) {
    try {
      const item = await window.desktop.resolve(name)
      if (!item.inRoot || item.hidden || item.entry?.plugin?.digest !== digest || useUi.getState().root?.path !== root)
        return setFailed(t('badSample'))
      close()
      useUi.getState().open([item.entry], 0)
    } catch { setFailed(t('badSample')) }
  }
  const build = () => {
    const agent = useAgent.getState()
    if (!ready || agent.projectRoot !== root) return
    agent.startBuild()
    agent.setView('split')
    close()
    requestAnimationFrame(() => document.getElementById('agent-prompt')?.focus())
  }

  return <dialog className="wb-dialog plugin-center" ref={dialog} onClose={close} onKeyDown={e => e.stopPropagation()}>
    <header>
      <Puzzle size={18} />
      <strong>{t('plugins')}</strong>
      <button disabled={busy} onClick={() => void manage({ action: 'install', root })}>{t('install')}</button>
      <button disabled={busy} onClick={() => void manage({ action: 'scan', root })}><RotateCw size={14} />{t('scan')}</button>
      <button aria-label={t('close')} onClick={close}><X size={16} /></button>
    </header>
    <div className="plugin-catalog">
      <p>{t('hint')}</p>
      {!!catalog?.nativeCount && <button disabled={busy} onClick={() => void manage({ action: 'resetViewers', root })}>
        {t('resetViewers')} ({catalog.nativeCount})
      </button>}
      {failed && <p role="alert">{t('error')} {failed}</p>}
      {catalog && (['project', 'user', 'example'] as const).map(scope => (
        <section key={scope}>
          <h3>{t(scope)}</h3>
          {scope !== 'example' && <code>{catalog[scope]}</code>}
          {catalog.items.filter(item => item.scope === scope).map(({ id, manifest, digest, enabled, error }) => {
            if (!manifest || !digest) return <p role="alert" key={id}>{id} · {error}</p>
            const rule = manifest.match
            return <article key={digest}>
              <Puzzle size={17} color={manifest.thumbnail.color} />
              <div>
                <strong>{manifest.name}</strong> <small>{id} {manifest.version && 'v' + manifest.version}</small>
                <div>{'marker' in rule
                  ? t('folder') + ' · ' + (rule.suffix ? '*' + rule.suffix + '/' : '') + rule.marker
                  : t('file') + ' · ' + rule.extensions.join(', ')}</div>
                <small>{t(manifest.logic ? 'logic' : 'view')}{manifest.writeMarker && ' · ' + t('write')}{manifest.thumbnail.provider && ' · ' + t('preview')}</small>
                {enabled && manifest.sample && <button type="button" disabled={busy}
                  onClick={() => void sample(manifest.sample!, digest)}>{t('sample')} · {manifest.sample}</button>}
              </div>
              <button disabled={busy} aria-pressed={!!enabled}
                onClick={() => void manage({ action: 'enable', root, enabled: !enabled, digest })}>
                {t(enabled ? 'disable' : 'enable')}
              </button>
              <div className="plugin-actions">
                <button disabled={busy} onClick={() => void manage({ action: 'export', root, digest })}>{t('export')}</button>
                {scope === 'user' && <button disabled={busy} onClick={() => void manage({ action: 'remove', root, digest })}>{t('remove')}</button>}
              </div>
            </article>
          })}
        </section>
      ))}
    </div>
    <footer>
      <button disabled={!ready || busy} onClick={build}><WandSparkles size={15} />{t('build')}</button>
    </footer>
  </dialog>
}
