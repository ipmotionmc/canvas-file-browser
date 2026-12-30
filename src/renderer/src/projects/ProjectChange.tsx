import { useState } from 'react'
import type { AgentMessage } from '@core/agent'
import { useT } from '../preferences/i18n'
import { problem } from '../plugins/AppLayer'
import { useAgent } from '../agent/store'
import { usePages } from '../mobile/pages'
import { openItem, useProjectTabs } from './tabs'

/** What a turn changed in the project of a plugin, and the way back. */
export function ProjectChange({ sessionId, message }: { sessionId: string; message: AgentMessage }) {
  const tr = useT(), [busy, setBusy] = useState(false), [error, fail] = useState(''), { items } = message.projectChange!
  const root = useAgent((s) => s.sessions.find((x) => x.id === sessionId)?.projectRoot), here = useProjectTabs((s) => !!s.root && s.root === root)
  // Partly undone counts as not undone, so that the button finishes it.
  const undone = items.every((i) => i.undone), tab = items.every((i) => i.tab === items[0].tab) ? items[0].tab : undefined
  const name = useProjectTabs((s) => here && tab ? s.items.find((i) => i.id === tab)?.name : undefined)
  const texts = items.map((i) => i.text), text = texts.length > 3 ? texts.slice(0, 2).join('、') + ' ' + tr('等 {n} 处改动').replace('{n}', String(texts.length)) : texts.join('、')
  const act = async () => {
    setBusy(true)
    fail('')
    try { await window.desktop.agent.undoProject(sessionId, message.id, !undone) } catch (e) { fail(problem(e)) } finally { setBusy(false) }
  }
  const show = () => { usePages.setState({ list: false, more: false }); if (useAgent.getState().view === 'conversation') useAgent.getState().setView('split'); openItem(tab!) }
  return <div className="project-change" data-undone={undone || undefined}>
    <div>{name && <button type="button" className="project-change-tab" onClick={show}>{name}</button>}<span>{text}{undone && <small>{tr('已撤销')}</small>}</span></div>
    <button type="button" disabled={busy || !here} onClick={() => void act()}>{tr(undone ? '恢复' : '撤销')}</button>
    {error && <p role="alert">{error}</p>}
  </div>
}
