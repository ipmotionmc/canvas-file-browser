import type { SlowReport } from '@core/diagnostics'
import { agentBusy } from '@core/agent'
import { useAgent } from './agent/store'
import { useUi } from './ui/store'

const EVERY = 10_000, LONGEST = 300, BUSY = 2500, INPUT = 300
interface Script { invoker?: string; sourceFunctionName?: string; sourceURL?: string; duration: number; forcedStyleAndLayoutDuration?: number }
interface Frame extends PerformanceEntry { blockingDuration: number; renderStart: number; styleAndLayoutStart: number; scripts: Script[] }

/** How much there is to draw. It tells a slow computer from a window that holds too much. */
function size() {
  const { sessions, activeId, view, drafts } = useAgent.getState(), active = sessions.find(s => s.id === activeId)
  const heap = (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize
  return {
    elements: document.querySelectorAll('*').length, rows: document.querySelector('.agent-messages')?.children.length ?? 0,
    messages: active?.messages.length ?? 0, sessions: sessions.length, busySessions: sessions.filter(s => agentBusy(s.status)).length,
    draft: activeId ? drafts[activeId]?.text.length ?? 0 : 0, view, mode: useUi.getState().mode, hidden: document.hidden,
    ...(heap && { heapMB: Math.round(heap / 1024 / 1024) }),
  }
}

/** Tells the log when the window was too busy to answer, for how long, and with what. Nothing is sent while it runs well. */
export function watchSlow(tell: (report: SlowReport) => void) {
  let longest = 0, busy = 0, tasks = 0, input = 0, key = '', worst: Frame | undefined
  const observers = [
    ['longtask', (entry: PerformanceEntry) => { tasks++; busy += entry.duration; longest = Math.max(longest, entry.duration) }],
    // Where the time went: scripts by name, or styles and layout.
    ['long-animation-frame', (entry: PerformanceEntry) => { if (!worst || entry.duration > worst.duration) worst = entry as Frame }],
    ['event', (entry: PerformanceEntry) => { if (entry.duration > input) { input = entry.duration; key = entry.name } }],
  ].flatMap(([type, take]) => {
    if (!PerformanceObserver.supportedEntryTypes.includes(type as string)) return []
    const observer = new PerformanceObserver(list => list.getEntries().forEach(take as (entry: PerformanceEntry) => void))
    observer.observe({ type: type as string, ...(type === 'event' && { durationThreshold: 104 }) } as PerformanceObserverInit)
    return [observer]
  })
  const timer = setInterval(() => {
    if (longest >= LONGEST || busy >= BUSY || input >= INPUT) tell({
      longest: Math.round(longest), busy: Math.round(busy), tasks, input: Math.round(input), ...(key && { event: key }),
      ...(worst && { frame: {
        ms: Math.round(worst.duration), layout: worst.styleAndLayoutStart ? Math.round(worst.startTime + worst.duration - worst.styleAndLayoutStart) : 0,
        scripts: [...worst.scripts].sort((a, b) => b.duration - a.duration).slice(0, 3).map(s =>
          `${s.sourceFunctionName || s.invoker || '?'} ${s.sourceURL?.split(/[\\/]/).at(-1)?.split('?')[0] ?? ''} ${Math.round(s.duration)}ms, layout ${Math.round(s.forcedStyleAndLayoutDuration ?? 0)}ms`),
      } }),
      ...size(),
    })
    longest = busy = tasks = input = 0; key = ''; worst = undefined
  }, EVERY)
  return () => { clearInterval(timer); for (const observer of observers) observer.disconnect() }
}
